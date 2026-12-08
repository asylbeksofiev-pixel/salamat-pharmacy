import { beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/db";
import { createOrder } from "@/server/orders/create";
import { eraseOrderOnRequest, ordersByPhoneWhere } from "@/server/orders/privacy";
import { planRepeat } from "@/server/orders/history";
import { browserOrdersWhere, isOrderOwner, newOwnerKey, ownerKeyHash, OWNER_COOKIE } from "@/server/orders/owner";
import { anonymizeOldQuestions, createQuestion } from "@/server/questions";
import { baseRows, cleanCatalog, csv, importCsv } from "./helpers";

const order = (o: Record<string, unknown>) => ({ idempotencyKey: randomUUID(), fulfillment: "PICKUP", name: "Айгерим", phone: "+7 701 123 45 67", consent: true, locale: "ru", ...o });

/** Minimal stand-in for Next's cookie jar. */
function jar(cookies: Record<string, string>) {
  const all = Object.entries(cookies).map(([name, value]) => ({ name, value }));
  return { get: (n: string) => all.find((c) => c.name === n), getAll: () => all } as unknown as Parameters<typeof browserOrdersWhere>[0];
}

async function setup() {
  await importCsv(csv(baseRows()), { publishNew: true });
  const sal1 = await prisma.pharmacy.findUniqueOrThrow({ where: { code: "SAL-01" } });
  const v200 = await prisma.productVariant.findUniqueOrThrow({ where: { salamatSku: "TS-1" } });
  return { sal1, v200 };
}

async function catalogId(article: string): Promise<string> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`SELECT min(id)::text AS id FROM public.pharmacy_products WHERE article = ${article}`;
  return rows[0]!.id;
}

describe("order for a loved one", () => {
  beforeEach(async () => {
    await cleanCatalog();
    await prisma.pharmacistQuestion.deleteMany();
  });

  it("requires the recipient's name and a valid phone", async () => {
    const { sal1, v200 } = await setup();
    const items = [{ variantId: v200.id, quantity: 1, seenPriceKzt: 300 }];
    const missing = await createOrder(order({ pharmacyId: sal1.id, items, forOther: true }), "c1");
    expect(!missing.ok && missing.status === 400 && missing.errors).toMatchObject({ recipientName: "recipientNameRequired", recipientPhone: "recipientPhoneRequired" });
    const badPhone = await createOrder(order({ pharmacyId: sal1.id, items, forOther: true, recipientName: "Мама", recipientPhone: "12345" }), "c1");
    expect(!badPhone.ok && badPhone.status === 400 && badPhone.errors.recipientPhone).toBe("recipientPhoneInvalid");
    expect(await prisma.order.count()).toBe(0);
  });

  it("stores the recipient separately from the customer and ignores recipient fields for oneself", async () => {
    const { sal1, v200 } = await setup();
    const items = [{ variantId: v200.id, quantity: 1, seenPriceKzt: 300 }];
    const res = await createOrder(order({ pharmacyId: sal1.id, items, forOther: true, recipientName: " Сауле Ахметова ", recipientPhone: "8 702 555 44 33" }), "c2");
    expect(res.ok).toBe(true);
    const saved = await prisma.order.findFirstOrThrow({ where: { forOther: true } });
    expect(saved.recipientName).toBe("Сауле Ахметова");
    expect(saved.recipientPhone).toBe("+77025554433");
    expect(saved.customerPhone).toBe("+77011234567");

    await createOrder(order({ pharmacyId: sal1.id, items, recipientName: "Лишнее", recipientPhone: "+77029998877" }), "c2");
    const self = await prisma.order.findFirstOrThrow({ where: { forOther: false } });
    expect(self.recipientName).toBeNull();
    expect(self.recipientPhone).toBeNull();
  });

  it("staff phone search finds an order by the recipient's phone; erasure removes the recipient", async () => {
    const { sal1, v200 } = await setup();
    await createOrder(order({ pharmacyId: sal1.id, items: [{ variantId: v200.id, quantity: 1, seenPriceKzt: 300 }], forOther: true, recipientName: "Сауле", recipientPhone: "+77025554433" }), "c3", { ownerKeyHash: ownerKeyHash(newOwnerKey()) });
    const where = ordersByPhoneWhere("8 702 555 44 33");
    expect(where).not.toBeNull();
    const found = await prisma.order.findFirstOrThrow({ where: where! });
    const res = await eraseOrderOnRequest({ orderId: found.id, actorId: null, reference: "test" });
    expect(res.ok).toBe(true);
    const after = await prisma.order.findUniqueOrThrow({ where: { id: found.id } });
    expect(after.recipientName).toBeNull();
    expect(after.recipientPhone).toBeNull();
    expect(after.ownerKeyHash).toBeNull();
  });
});

describe("order history belongs to the browser that placed the orders", () => {
  beforeEach(cleanCatalog);

  it("lists only orders with this browser's key; the phone or order number opens nothing", async () => {
    const { sal1, v200 } = await setup();
    const mine = newOwnerKey();
    const theirs = newOwnerKey();
    const items = [{ variantId: v200.id, quantity: 1, seenPriceKzt: 300 }];
    const a = await createOrder(order({ pharmacyId: sal1.id, items }), "h1", { ownerKeyHash: ownerKeyHash(mine) });
    const b = await createOrder(order({ pharmacyId: sal1.id, items }), "h2", { ownerKeyHash: ownerKeyHash(theirs) });
    expect(a.ok && b.ok).toBe(true);
    const myJar = jar({ [OWNER_COOKIE]: mine });
    const list = await prisma.order.findMany({ where: browserOrdersWhere(myJar)! });
    expect(list.map((o) => o.publicId)).toEqual([a.ok ? a.publicId : ""]);

    const other = await prisma.order.findUniqueOrThrow({ where: { publicId: b.ok ? b.publicId : "" } });
    expect(isOrderOwner(myJar, other)).toBe(false);
    expect(isOrderOwner(jar({}), other)).toBe(false);
    expect(isOrderOwner(jar({ [OWNER_COOKIE]: "not-a-key" }), other)).toBe(false);
    expect(browserOrdersWhere(jar({}))).toBeNull();
    expect(isOrderOwner(jar({ [OWNER_COOKIE]: theirs }), other)).toBe(true);
    // An anonymised order is no longer shown, even to its owner.
    await prisma.order.update({ where: { id: other.id }, data: { anonymizedAt: new Date() } });
    expect(isOrderOwner(jar({ [OWNER_COOKIE]: theirs }), { ...other, anonymizedAt: new Date() })).toBe(false);
  });
});

describe("repeat order", () => {
  it("maps old lines back to cart ids, merges duplicates, caps quantities and names what is gone", async () => {
    const para = await catalogId("P-500-20");
    const plan = await planRepeat(
      [
        { variantId: "cv1", catalogItemId: null, skuSnapshot: "TS-1", nameSnapshot: "Тестофен", quantity: 3 },
        { variantId: "cv1", catalogItemId: null, skuSnapshot: "TS-1", nameSnapshot: "Тестофен", quantity: 9 },
        { variantId: null, catalogItemId: para, skuSnapshot: "P-500-20", nameSnapshot: "Парацетамол", quantity: 1 },
        { variantId: null, catalogItemId: null, skuSnapshot: "ASP-100", nameSnapshot: "Аспирин Кардио", quantity: 2 },
        { variantId: null, catalogItemId: null, skuSnapshot: "DUP-001", nameSnapshot: "Бинт", quantity: 1 },
        { variantId: null, catalogItemId: null, skuSnapshot: null, nameSnapshot: "Снятый товар", quantity: 1 },
      ],
      10,
    );
    expect(plan.lines).toEqual([
      { variantId: "cv1", name: "Тестофен", quantity: 10 },
      { variantId: para, name: "Парацетамол", quantity: 1 },
      { variantId: await catalogId("ASP-100"), name: "Аспирин Кардио", quantity: 2 },
    ]);
    // An article shared by two products is not guessed.
    expect(plan.missing).toEqual(["Бинт", "Снятый товар"]);
  });
});

describe("ask a pharmacist", () => {
  beforeEach(async () => {
    await cleanCatalog();
    await prisma.pharmacistQuestion.deleteMany();
  });
  const q = (o: Record<string, unknown>) => ({ topic: "composition", question: "Есть ли лактоза?", phone: "+7 701 123 45 67", consent: true, locale: "ru", ...o });

  it("saves a question about a published product with consent and a normalised phone", async () => {
    const { v200 } = await setup();
    const res = await createQuestion(q({ productRef: v200.id, name: "Айгерим" }), "qa1");
    expect(res.ok).toBe(true);
    const saved = await prisma.pharmacistQuestion.findFirstOrThrow();
    expect(saved).toMatchObject({ productName: "Тестофен 200 мг №10 табл.", productArticle: "TS-1", customerPhone: "+77011234567", customerName: "Айгерим", status: "NEW", variantId: v200.id });
    expect(saved.consentVersion).toBeTruthy();
  });

  it("accepts catalogue products and rejects unknown ones, missing consent and bad phones", async () => {
    const res = await createQuestion(q({ productRef: await catalogId("ASP-100") }), "qa2");
    expect(res.ok).toBe(true);
    expect((await prisma.pharmacistQuestion.findFirstOrThrow()).productName).toBe("Аспирин Кардио 100 мг №28 табл.");
    const missing = await createQuestion(q({ productRef: "cknotaproduct000000000000" }), "qa3");
    expect(!missing.ok && missing.status).toBe(404);
    const noConsent = await createQuestion(q({ productRef: await catalogId("ASP-100"), consent: false }), "qa3");
    expect(!noConsent.ok && noConsent.status === 400 && noConsent.errors.consent).toBe("consentRequired");
    const badPhone = await createQuestion(q({ productRef: await catalogId("ASP-100"), phone: "123" }), "qa3");
    expect(!badPhone.ok && badPhone.status === 400 && badPhone.errors.phone).toBe("phoneInvalid");
    const empty = await createQuestion(q({ productRef: await catalogId("ASP-100"), question: "   " }), "qa3");
    expect(!empty.ok && empty.status === 400 && empty.errors.question).toBe("questionRequired");
    expect(await prisma.pharmacistQuestion.count()).toBe(1);
  });

  it("limits how often one client can ask", async () => {
    const ref = await catalogId("ASP-100");
    for (let i = 0; i < 3; i++) expect((await createQuestion(q({ productRef: ref }), "qa-limit")).ok).toBe(true);
    const fourth = await createQuestion(q({ productRef: ref }), "qa-limit");
    expect(!fourth.ok && fourth.status).toBe(429);
    expect(await prisma.pharmacistQuestion.count()).toBe(3);
  });

  it("anonymises old questions and closes unfinished ones", async () => {
    const ref = await catalogId("ASP-100");
    await createQuestion(q({ productRef: ref, name: "Айгерим" }), "qa-old");
    await createQuestion(q({ productRef: ref }), "qa-new");
    const [old] = await prisma.pharmacistQuestion.findMany({ orderBy: { createdAt: "asc" } });
    await prisma.$executeRaw`UPDATE "PharmacistQuestion" SET "updatedAt" = now() - interval '400 days' WHERE id = ${old!.id}`;
    expect(await anonymizeOldQuestions(365)).toBe(1);
    const after = await prisma.pharmacistQuestion.findUniqueOrThrow({ where: { id: old!.id } });
    expect(after.status).toBe("CLOSED");
    expect(after.customerName).toBeNull();
    expect(after.customerPhone).not.toContain("701");
    expect(after.question).not.toContain("лактоз");
    expect(after.anonymizedAt).not.toBeNull();
    expect(after.productName).toBe("Аспирин Кардио 100 мг №28 табл.");
    expect(await anonymizeOldQuestions(365)).toBe(0);
  });
});
