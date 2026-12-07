import { beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/db";
import { saveSetting, getSettings } from "@/server/settings";
import { runRetention, retentionRisk } from "@/server/retention";
import { eraseOrderOnRequest, ordersByPhoneWhere } from "@/server/orders/privacy";
import { pendingNotificationWhere } from "@/server/orders/notify";
import { cleanCatalog } from "./helpers";

const PHONE = "+77011234567";
const DAY = 86400_000;

async function makeOrder(o: { status?: "NEW" | "PROCESSING" | "CONFIRMED" | "READY" | "COMPLETED" | "CANCELLED"; ageDays?: number; phone?: string; notifiedAt?: Date | null; createdMinutesAgo?: number } = {}) {
  const pharmacy = await prisma.pharmacy.findUniqueOrThrow({ where: { code: "SAL-01" } });
  const created = new Date(Date.now() - (o.createdMinutesAgo ?? 0) * 60_000 - (o.ageDays ?? 0) * DAY);
  const order = await prisma.order.create({
    data: {
      publicId: `S-${randomUUID().slice(0, 4).toUpperCase().replace(/[^2-9A-Z]/g, "X")}-TEST`,
      idempotencyKey: randomUUID(),
      customerName: "Айгерим",
      customerPhone: o.phone ?? PHONE,
      customerComment: "звонить после 18:00, мой второй номер 87017654321",
      pharmacyId: pharmacy.id,
      status: o.status ?? "NEW",
      consentAt: created,
      consentVersion: "test",
      clientIpHash: "abc",
      notifiedAt: o.notifiedAt === undefined ? new Date() : o.notifiedAt,
      createdAt: created,
      items: { create: [{ nameSnapshot: "Тестофен 200 мг", quantity: 1 }] },
      events: { create: [{ toStatus: "NEW", note: "Заявка с сайта" }] },
      notes: { create: [{ body: "Покупатель просил перезвонить на 87017654321, Айгерим" }] },
    },
  });
  if (o.status && o.status !== "NEW") await prisma.orderEvent.create({ data: { orderId: order.id, fromStatus: "NEW", toStatus: o.status, note: "клиент Айгерим подтвердила по телефону 87017654321" } });
  // updatedAt is maintained by Prisma; move it back to simulate an old request.
  await prisma.$executeRaw`UPDATE "Order" SET "updatedAt" = ${created} WHERE id = ${order.id}`;
  return order;
}

async function textOf(orderId: string) {
  const o = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { notes: true, events: true } });
  return JSON.stringify({ o: { ...o, events: undefined, notes: undefined }, notes: o.notes.map((n) => n.body), events: o.events.map((e) => e.note) });
}

describe("retention: anonymisation removes every copy of contact data", () => {
  beforeEach(async () => {
    await cleanCatalog();
    await saveSetting("retention", { orderPiiDays: 180, activeOrderDays: null });
  });

  it("clears staff notes and status comments together with the contacts", async () => {
    const old = await makeOrder({ status: "COMPLETED", ageDays: 200 });
    const res = await runRetention();
    expect(res.anonymized).toBe(1);
    const text = await textOf(old.id);
    expect(text).not.toContain("87017654321");
    expect(text).not.toContain("Айгерим");
    expect(text).not.toContain(PHONE);
    const after = await prisma.order.findUniqueOrThrow({ where: { id: old.id }, include: { items: true, notes: true } });
    expect(after.anonymizedAt).not.toBeNull();
    expect(after.items).toHaveLength(1); // composition without contacts is kept
    expect(after.notes).toHaveLength(1); // the fact that a note existed stays, its text does not
  });

  it("does not touch recent requests", async () => {
    const recent = await makeOrder({ status: "COMPLETED", ageDays: 10 });
    await runRetention();
    expect(await textOf(recent.id)).toContain(PHONE);
  });

  it("keeps unfinished requests while no term for them is approved, and reports them as a risk", async () => {
    const stuck = await makeOrder({ status: "NEW", ageDays: 400 });
    const processing = await makeOrder({ status: "PROCESSING", ageDays: 400 });
    const res = await runRetention();
    expect(res.activeExpired).toBe(0);
    expect(await textOf(stuck.id)).toContain(PHONE);
    expect(await textOf(processing.id)).toContain(PHONE);
    const risk = await retentionRisk();
    expect(risk.activeOrderDays).toBeNull();
    expect(risk.unfinishedOlderThanPiiDays).toBe(2);
  });

  it("once a term is approved, cancels and anonymises unfinished requests older than it", async () => {
    await saveSetting("retention", { orderPiiDays: 180, activeOrderDays: 60 });
    const stuck = await makeOrder({ status: "NEW", ageDays: 61 });
    const ready = await makeOrder({ status: "READY", ageDays: 90 });
    const fresh = await makeOrder({ status: "PROCESSING", ageDays: 5 });
    const res = await runRetention();
    expect(res.activeExpired).toBe(2);
    for (const o of [stuck, ready]) {
      const after = await prisma.order.findUniqueOrThrow({ where: { id: o.id }, include: { events: { orderBy: { createdAt: "desc" } } } });
      expect(after.status).toBe("CANCELLED");
      expect(after.anonymizedAt).not.toBeNull();
      expect(after.events[0].toStatus).toBe("CANCELLED");
      expect(await textOf(o.id)).not.toContain("87017654321");
    }
    expect(await textOf(fresh.id)).toContain(PHONE);
    expect((await retentionRisk()).unfinishedOlderThanPiiDays).toBe(0);
  });

  it("the default settings have no term for unfinished requests (a decision for SALAMAT)", async () => {
    await prisma.siteSetting.deleteMany({ where: { key: "retention" } });
    expect((await getSettings()).retention.activeOrderDays).toBeNull();
  });
});

describe("requests from a customer about their data", () => {
  beforeEach(cleanCatalog);

  it("finds the customer's requests by phone number in any spelling", async () => {
    const a = await makeOrder({ phone: PHONE });
    await makeOrder({ phone: "+77019999999" });
    for (const typed of ["8 701 123 45 67", "+7 (701) 123-45-67", "7011234567"]) {
      const where = ordersByPhoneWhere(typed);
      expect(where).not.toBeNull();
      const found = await prisma.order.findMany({ where: where!, select: { id: true } });
      expect(found.map((f) => f.id)).toEqual([a.id]);
    }
    expect(ordersByPhoneWhere("S-ABCD")).toBeNull();
  });

  it("erases contacts, notes and comments, cancels an unfinished request and logs only the reference", async () => {
    const o = await makeOrder({ status: "PROCESSING" });
    const res = await eraseOrderOnRequest({ orderId: o.id, actorId: null, reference: "Обращение №12 от 07.12.2026" });
    expect(res.ok).toBe(true);
    const after = await prisma.order.findUniqueOrThrow({ where: { id: o.id } });
    expect(after.status).toBe("CANCELLED");
    expect(after.anonymizedAt).not.toBeNull();
    expect(await textOf(o.id)).not.toContain("87017654321");
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "order.erase" } });
    expect(JSON.stringify(log)).not.toContain("701");
    expect(log.summary).toContain("Обращение №12");
    const again = await eraseOrderOnRequest({ orderId: o.id, actorId: null, reference: "Обращение №12" });
    expect(again.ok).toBe(false);
  });

  it("refuses a reference that contains a phone number or e-mail (it is stored in the audit log)", async () => {
    const o = await makeOrder();
    for (const reference of ["звонок с 87011234567", "письмо от aigerim@mail.kz", ""]) {
      const res = await eraseOrderOnRequest({ orderId: o.id, actorId: null, reference });
      expect(res.ok).toBe(false);
    }
    expect(await textOf(o.id)).toContain(PHONE);
  });
});

describe("e-mail notices that did not go out", () => {
  beforeEach(cleanCatalog);

  it("selects new requests without a sent notice, not the ones just created or already anonymised", async () => {
    const lost = await makeOrder({ notifiedAt: null, createdMinutesAgo: 30 });
    await makeOrder({ notifiedAt: null, createdMinutesAgo: 1 }); // after() may still be sending it
    await makeOrder({ notifiedAt: new Date(), createdMinutesAgo: 30 });
    await makeOrder({ notifiedAt: null, createdMinutesAgo: 30, status: "CANCELLED" });
    const found = await prisma.order.findMany({ where: pendingNotificationWhere(), select: { id: true } });
    expect(found.map((f) => f.id)).toEqual([lost.id]);
  });
});
