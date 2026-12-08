import { beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { createOrder } from "@/server/orders/create";
import {
  derivePickupCodes,
  ensurePickupCode,
  extendPickupCodeForReady,
  issuePickup,
  lookupPickup,
  PICKUP_LIMITS,
  releaseExpiredPickupCodes,
  shortCodeLookupHash,
} from "@/server/orders/pickup";
import type { StaffUser } from "@/server/auth/session";
import type { RoleCode } from "@prisma/client";
import { baseRows, cleanCatalog, csv, importCsv } from "./helpers";

async function staff(email: string, name: string, roles: RoleCode[], pharmacyIds: string[]): Promise<StaffUser> {
  const u = await prisma.adminUser.upsert({ where: { email }, update: { name }, create: { email, name, passwordHash: "x" } });
  return { id: u.id, email, name, roles, pharmacyIds };
}

async function setup() {
  await importCsv(csv(baseRows()), { publishNew: true });
  const [sal1, sal2] = await Promise.all([
    prisma.pharmacy.findUniqueOrThrow({ where: { code: "SAL-01" } }),
    prisma.pharmacy.findUniqueOrThrow({ where: { code: "SAL-02" } }),
  ]);
  const v200 = await prisma.productVariant.findUniqueOrThrow({ where: { salamatSku: "TS-1" } });
  const cashier = await staff("pickup-cashier1@test.local", "Кассир Один", ["CASHIER"], [sal1.id]);
  const cashierB = await staff("pickup-cashier1b@test.local", "Кассир Два", ["CASHIER"], [sal1.id]);
  const otherBranch = await staff("pickup-cashier2@test.local", "Кассир Другой", ["CASHIER"], [sal2.id]);
  const operator = await staff("pickup-operator@test.local", "Оператор", ["OPERATOR"], []);
  return { sal1, sal2, v200, cashier, cashierB, otherBranch, operator };
}

let clientN = 0;
async function placeOrder(pharmacyId: string, variantId: string) {
  const res = await createOrder(
    { idempotencyKey: randomUUID(), fulfillment: "PICKUP", name: "Айгерим", phone: "+7 701 123 45 67", consent: true, locale: "ru", pharmacyId, items: [{ variantId, quantity: 2, seenPriceKzt: 300 }] },
    `pickup-client-${++clientN}`,
  );
  if (!res.ok) throw new Error(`order failed: ${JSON.stringify(res)}`);
  const order = await prisma.order.findUniqueOrThrow({ where: { id: res.orderId }, include: { pickupCode: true } });
  return { order, codes: derivePickupCodes(order.pickupCode!.seed) };
}

/** What the operator does in the order card: confirm, then mark as ready (the code is extended for pickup). */
async function markReady(orderId: string, by: StaffUser) {
  await prisma.$transaction(async (tx) => {
    await tx.order.update({ where: { id: orderId }, data: { status: "READY" } });
    await tx.orderEvent.createMany({
      data: [
        { orderId, fromStatus: "NEW", toStatus: "CONFIRMED", adminUserId: by.id, via: "order_card" },
        { orderId, fromStatus: "CONFIRMED", toStatus: "READY", adminUserId: by.id, via: "order_card" },
      ],
    });
    await extendPickupCodeForReady(tx, orderId);
  });
}

describe("order pickup codes", () => {
  beforeEach(cleanCatalog);

  it("every new order gets a code that contains nothing about the order", async () => {
    const { sal1, v200 } = await setup();
    const { order, codes } = await placeOrder(sal1.id, v200.id);
    const row = order.pickupCode!;
    expect(codes.barcode).toMatch(/^91\d{18}$/);
    expect(codes.shortCode).toMatch(/^\d{6}$/);
    // Nothing in the database holds a code in clear text.
    const stored = JSON.stringify(row);
    expect(stored).not.toContain(codes.barcode);
    expect(stored).not.toContain(codes.shortCode);
    // The code is not the order number, the phone or an article.
    for (const part of [order.publicId.replace(/-/g, ""), "77011234567", "TS-1"]) expect(codes.barcode).not.toContain(part);
    expect(row.expiresAt.getTime() - order.createdAt.getTime()).toBe(7 * 86_400_000);
  });

  it("full path: scan shows the order, confirmation issues it once, then both codes stop working", async () => {
    const { sal1, v200, cashier, operator } = await setup();
    const { order, codes } = await placeOrder(sal1.id, v200.id);

    // Not ready yet: the cashier sees the order but cannot hand it over.
    const early = await lookupPickup(cashier, { code: codes.barcode, stationId: sal1.id });
    expect(early.ok && early.order.state).toBe("not_ready");
    const tooEarly = await issuePickup(cashier, { code: codes.barcode, stationId: sal1.id, orderId: order.id });
    expect(!tooEarly.ok && tooEarly.error).toBe("not_ready");
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("NEW");

    await markReady(order.id, operator);
    const scan = await lookupPickup(cashier, { code: codes.barcode, stationId: sal1.id });
    expect(scan.ok).toBe(true);
    if (!scan.ok) return;
    expect(scan.order).toMatchObject({ id: order.id, publicId: order.publicId, state: "ready", status: "READY", via: "barcode", totalKzt: 600 });
    expect(scan.order.items).toEqual([expect.objectContaining({ name: "Тестофен 200 мг №10 табл.", article: "TS-1", quantity: 2, unitPriceKzt: 300, lineTotalKzt: 600 })]);
    expect(scan.order.confirmedAt).not.toBeNull();
    expect(scan.order.readyAt).not.toBeNull();
    // A cashier has no right to customer contacts.
    expect(scan.order.customer).toBeNull();
    expect(scan.order.customerHidden).toBe("no_permission");
    // Scanning alone changes nothing.
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("READY");

    const before = Date.now();
    const issued = await issuePickup(cashier, { code: codes.barcode, stationId: sal1.id, orderId: order.id });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    expect(issued.issuedBy).toBe("Кассир Один");
    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: { events: { orderBy: { createdAt: "asc" } }, pickupCode: true } });
    expect(saved.status).toBe("COMPLETED");
    expect(saved.issuedById).toBe(cashier.id);
    expect(saved.issuedAt!.toISOString()).toBe(issued.issuedAt);
    expect(Math.abs(saved.issuedAt!.getTime() - before)).toBeLessThan(60_000);
    const last = saved.events[saved.events.length - 1];
    expect(last).toMatchObject({ fromStatus: "READY", toStatus: "COMPLETED", adminUserId: cashier.id, via: "barcode" });
    expect(saved.pickupCode).toMatchObject({ revokedReason: "issued", activeShortHash: null });
    const auditRow = await prisma.auditLog.findFirstOrThrow({ where: { action: "order.issue", entityId: order.id } });
    expect(auditRow.adminUserId).toBe(cashier.id);
    expect(JSON.stringify(auditRow)).not.toContain(codes.barcode);
    expect(JSON.stringify(auditRow)).not.toContain(codes.shortCode);

    // Repeat scan: "already issued" with time and staff; issuing again is refused, nothing changes.
    const again = await lookupPickup(cashier, { code: codes.barcode, stationId: sal1.id });
    expect(again.ok && again.order.state).toBe("issued");
    expect(again.ok && again.order.issuedBy).toBe("Кассир Один");
    const twice = await issuePickup(cashier, { code: codes.barcode, stationId: sal1.id, orderId: order.id });
    expect(!twice.ok && twice.error).toBe("already_issued");
    const viaShort = await issuePickup(cashier, { code: codes.shortCode, stationId: sal1.id, orderId: order.id });
    expect(!viaShort.ok && viaShort.error).toBe("already_issued");
    expect(await prisma.orderEvent.count({ where: { orderId: order.id, toStatus: "COMPLETED" } })).toBe(1);
  });

  it("manual 6-digit code works like the barcode and is recorded as such", async () => {
    const { sal1, v200, cashier, operator } = await setup();
    const { order, codes } = await placeOrder(sal1.id, v200.id);
    await markReady(order.id, operator);
    const typed = `${codes.shortCode.slice(0, 3)} ${codes.shortCode.slice(3)}`;
    const found = await lookupPickup(cashier, { code: typed, stationId: sal1.id });
    expect(found.ok && found.order.via).toBe("manual_code");
    const issued = await issuePickup(cashier, { code: typed, stationId: sal1.id, orderId: order.id });
    expect(issued.ok).toBe(true);
    const ev = await prisma.orderEvent.findFirstOrThrow({ where: { orderId: order.id, toStatus: "COMPLETED" } });
    expect(ev.via).toBe("manual_code");
    // The barcode stops working too.
    const scan = await lookupPickup(cashier, { code: codes.barcode, stationId: sal1.id });
    expect(scan.ok && scan.order.state).toBe("issued");
  });

  it("another pharmacy's cashier learns nothing about the order", async () => {
    const { sal1, sal2, v200, otherBranch, operator } = await setup();
    const { order, codes } = await placeOrder(sal1.id, v200.id);
    await markReady(order.id, operator);
    const res = await lookupPickup(otherBranch, { code: codes.barcode, stationId: sal2.id });
    expect(res).toEqual({ ok: false, error: "wrong_branch" });
    const short = await lookupPickup(otherBranch, { code: codes.shortCode, stationId: sal2.id });
    expect(short).toEqual({ ok: false, error: "wrong_branch" });
    const issue = await issuePickup(otherBranch, { code: codes.barcode, stationId: sal2.id, orderId: order.id });
    expect(issue).toEqual({ ok: false, error: "wrong_branch" });
    // Choosing the order's pharmacy as the station is refused by the server: it is not assigned to this cashier.
    expect(await lookupPickup(otherBranch, { code: codes.barcode, stationId: sal1.id })).toEqual({ ok: false, error: "forbidden" });
    expect(await issuePickup(otherBranch, { code: codes.barcode, stationId: sal1.id, orderId: order.id })).toEqual({ ok: false, error: "forbidden" });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("READY");
  });

  it("two cashiers confirming at the same moment: exactly one issues", async () => {
    const { sal1, v200, cashier, cashierB, operator } = await setup();
    const { order, codes } = await placeOrder(sal1.id, v200.id);
    await markReady(order.id, operator);
    const results = await Promise.all([
      issuePickup(cashier, { code: codes.barcode, stationId: sal1.id, orderId: order.id }),
      issuePickup(cashierB, { code: codes.shortCode, stationId: sal1.id, orderId: order.id }),
      issuePickup(cashier, { code: codes.barcode, stationId: sal1.id, orderId: order.id }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    for (const r of results.filter((x) => !x.ok)) expect(!r.ok && r.error).toBe("already_issued");
    const winner = results.find((r) => r.ok);
    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.status).toBe("COMPLETED");
    expect(winner?.ok && winner.issuedBy).toBe(saved.issuedById === cashier.id ? "Кассир Один" : "Кассир Два");
    expect(await prisma.orderEvent.count({ where: { orderId: order.id, toStatus: "COMPLETED" } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "order.issue", entityId: order.id } })).toBe(1);
  });

  it("cancelled orders and expired codes are reported as such and cannot be issued", async () => {
    const { sal1, v200, cashier, operator } = await setup();
    const cancelled = await placeOrder(sal1.id, v200.id);
    await prisma.$transaction(async (tx) => {
      await tx.order.update({ where: { id: cancelled.order.id }, data: { status: "CANCELLED" } });
      await tx.orderPickupCode.update({ where: { orderId: cancelled.order.id }, data: { revokedAt: new Date(), revokedReason: "cancelled", activeShortHash: null } });
    });
    expect(await lookupPickup(cashier, { code: cancelled.codes.barcode, stationId: sal1.id })).toEqual({ ok: false, error: "cancelled", publicId: cancelled.order.publicId });
    expect(await lookupPickup(cashier, { code: cancelled.codes.shortCode, stationId: sal1.id })).toEqual({ ok: false, error: "cancelled", publicId: cancelled.order.publicId });

    const old = await placeOrder(sal1.id, v200.id);
    await prisma.orderPickupCode.update({ where: { orderId: old.order.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await lookupPickup(cashier, { code: old.codes.barcode, stationId: sal1.id })).toEqual({ ok: false, error: "expired", publicId: old.order.publicId });
    // The daily cleanup frees the 6 digits; the order still answers "expired".
    expect(await releaseExpiredPickupCodes()).toBe(1);
    expect(await lookupPickup(cashier, { code: old.codes.shortCode, stationId: sal1.id })).toEqual({ ok: false, error: "expired", publicId: old.order.publicId });
    // When an order with an expired code becomes ready, the code works again for 3 more days.
    const late = await placeOrder(sal1.id, v200.id);
    await prisma.orderPickupCode.update({ where: { orderId: late.order.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await markReady(late.order.id, operator);
    const revived = await prisma.orderPickupCode.findUniqueOrThrow({ where: { orderId: late.order.id } });
    expect(revived.expiresAt.getTime()).toBeGreaterThan(Date.now() + 2.9 * 86_400_000);
    expect((await issuePickup(cashier, { code: late.codes.barcode, stationId: sal1.id, orderId: late.order.id })).ok).toBe(true);
  });

  it("limits wrong 6-digit codes per cashier; barcodes keep working", async () => {
    const { sal1, v200, cashier, operator } = await setup();
    const { order, codes } = await placeOrder(sal1.id, v200.id);
    await markReady(order.id, operator);
    let wrong = 100000;
    const nextWrong = () => {
      for (;;) {
        const c = String(wrong++);
        if (c !== codes.shortCode) return c;
      }
    };
    for (let i = 0; i < PICKUP_LIMITS.shortMissesPerUser; i++) {
      expect(await lookupPickup(cashier, { code: nextWrong(), stationId: sal1.id })).toEqual({ ok: false, error: "not_found" });
    }
    const blocked = await lookupPickup(cashier, { code: codes.shortCode, stationId: sal1.id });
    expect(!blocked.ok && blocked.error).toBe("rate_limited");
    expect(!blocked.ok && blocked.retryAfterSec).toBeGreaterThan(0);
    // The right 6-digit code is blocked too, so guessing gains nothing; the scanner still works.
    const scan = await lookupPickup(cashier, { code: codes.barcode, stationId: sal1.id });
    expect(scan.ok).toBe(true);
  });

  it("operators see contacts; anonymised orders show none", async () => {
    const { sal1, v200, operator } = await setup();
    const { order, codes } = await placeOrder(sal1.id, v200.id);
    await markReady(order.id, operator);
    const res = await lookupPickup(operator, { code: codes.barcode, stationId: sal1.id });
    expect(res.ok && res.order.customer).toEqual({ name: "Айгерим", phone: "+77011234567" });
    await prisma.order.update({ where: { id: order.id }, data: { anonymizedAt: new Date() } });
    const anon = await lookupPickup(operator, { code: codes.barcode, stationId: sal1.id });
    expect(anon.ok && anon.order.customer).toBeNull();
    expect(anon.ok && anon.order.customerHidden).toBe("anonymized");
  });

  it("orders placed before pickup codes existed get one on first view", async () => {
    const { sal1, v200, cashier, operator } = await setup();
    const { order } = await placeOrder(sal1.id, v200.id);
    await prisma.orderPickupCode.delete({ where: { orderId: order.id } });
    const [a, b] = await Promise.all([ensurePickupCode(order.id), ensurePickupCode(order.id)]);
    expect(a?.orderId).toBe(order.id);
    expect(b?.seed).toBe(a?.seed);
    await markReady(order.id, operator);
    const codes = derivePickupCodes(a!.seed);
    expect((await issuePickup(cashier, { code: codes.barcode, stationId: sal1.id, orderId: order.id })).ok).toBe(true);
    // Finished orders never get a new code.
    await prisma.orderPickupCode.delete({ where: { orderId: order.id } });
    expect(await ensurePickupCode(order.id)).toBeNull();
  });

  it("two working codes can never share the same 6 digits", async () => {
    const { sal1, v200 } = await setup();
    const a = await placeOrder(sal1.id, v200.id);
    const b = await placeOrder(sal1.id, v200.id);
    const err = await prisma.orderPickupCode
      .update({ where: { orderId: b.order.id }, data: { activeShortHash: shortCodeLookupHash(a.codes.shortCode) } })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect((err as Prisma.PrismaClientKnownRequestError).code).toBe("P2002");
  });

  it("the database refuses an issue time on an order that is not completed", async () => {
    const { sal1, v200 } = await setup();
    const { order } = await placeOrder(sal1.id, v200.id);
    await expect(prisma.order.update({ where: { id: order.id }, data: { issuedAt: new Date() } })).rejects.toThrow();
  });
});
