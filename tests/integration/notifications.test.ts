import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

// Server actions read the session cookie: an empty cookie jar = an unauthenticated visitor.
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }), headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { prisma } from "@/server/db";
import { createOrder } from "@/server/orders/create";
import { applyDeliveryReceipt, enqueueOrderNotifications, MAX_ATTEMPTS, processDueNotifications, processNotification, resendOrderNotifications } from "@/server/notifications/queue";
import { setProviderForTests } from "@/server/notifications/registry";
import type { OrderNotificationProvider, OutgoingMessage, SendResult } from "@/server/notifications/provider";
import { canAccessPharmacy } from "@/server/auth/permissions";
import { resendWhatsappNotices } from "@/app/admin/(panel)/orders/actions";
import { baseRows, cleanCatalog, csv, importCsv } from "./helpers";

class FakeProvider implements OrderNotificationProvider {
  name = "fake";
  simulated = false;
  sent: OutgoingMessage[] = [];
  next: SendResult[] = [];
  isConfigured = () => true;
  async send(m: OutgoingMessage): Promise<SendResult> {
    this.sent.push(m);
    return this.next.shift() ?? { ok: true, providerMessageId: `msg-${this.sent.length}` };
  }
}

async function setup() {
  await importCsv(csv(baseRows()), { publishNew: true });
  const [sal1, sal2] = await Promise.all([prisma.pharmacy.findUniqueOrThrow({ where: { code: "SAL-01" } }), prisma.pharmacy.findUniqueOrThrow({ where: { code: "SAL-02" } })]);
  const v200 = await prisma.productVariant.findUniqueOrThrow({ where: { salamatSku: "TS-1" } });
  return { sal1, sal2, v200 };
}
const place = (pharmacyId: string, variantId: string, extra: Record<string, unknown> = {}) =>
  createOrder({ idempotencyKey: randomUUID(), fulfillment: "PICKUP", name: "Айгерим", phone: "+7 701 123 45 67", consent: true, locale: "ru", pharmacyId, items: [{ variantId, quantity: 2 }], ...extra }, "client");
const recipient = (pharmacyId: string, phone = "+77015550001", label = "Касса 1") => prisma.branchNotificationRecipient.create({ data: { pharmacyId, label, phone } });

let provider: FakeProvider;
beforeEach(async () => {
  await cleanCatalog();
  await prisma.branchNotificationRecipient.deleteMany();
  provider = new FakeProvider();
  setProviderForTests(provider);
});

describe("notification queue", () => {
  it("queues a notice for the branch's cashier in the same step as saving the request, and sends it", async () => {
    const { sal1, sal2, v200 } = await setup();
    await recipient(sal1.id);
    await recipient(sal2.id, "+77015550002", "Касса другой аптеки");
    const res = await place(sal1.id, v200.id);
    expect(res.ok).toBe(true);
    const rows = await prisma.orderNotification.findMany();
    expect(rows).toHaveLength(1); // only the selected branch's cashier
    expect(rows[0].status).toBe("PENDING");
    const out = await processDueNotifications();
    expect(out.sent).toBe(1);
    expect(provider.sent).toHaveLength(1);
    expect(provider.sent[0].to).toBe("+77015550001");
    expect(provider.sent[0].text).toContain("Тестофен 200 мг №10 табл.");
    expect(provider.sent[0].text).toContain("арт. TS-1");
    const after = await prisma.orderNotification.findFirstOrThrow();
    expect(after).toMatchObject({ status: "SENT", attempts: 1, providerMessageId: "msg-1", lastError: null });
    expect(after.lastAttemptAt).toBeTruthy();
  });

  it("keeps the request when WhatsApp is unavailable, retries with a delay, then gives up visibly", async () => {
    const { sal1, v200 } = await setup();
    await recipient(sal1.id);
    const res = await place(sal1.id, v200.id);
    expect(res.ok).toBe(true);
    provider.next = [{ ok: false, retryable: true, code: "http_503" }];
    await processDueNotifications();
    let n = await prisma.orderNotification.findFirstOrThrow();
    expect(n).toMatchObject({ status: "PENDING", attempts: 1, lastError: "http_503" });
    expect(n.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    expect(await prisma.order.count()).toBe(1);
    // not due yet: nothing is sent again
    expect((await processDueNotifications()).tried).toBe(0);
    // exhaust the attempts
    for (let i = 1; i < MAX_ATTEMPTS; i++) {
      await prisma.orderNotification.update({ where: { id: n.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
      provider.next = [{ ok: false, retryable: true, code: "http_503" }];
      await processDueNotifications();
    }
    n = await prisma.orderNotification.findFirstOrThrow();
    expect(n).toMatchObject({ status: "FAILED", attempts: MAX_ATTEMPTS, lastError: "http_503" });
    expect(await prisma.order.count()).toBe(1);
  });

  it("fails at once on a permanent error and never stores phone numbers or text in the error", async () => {
    const { sal1, v200 } = await setup();
    await recipient(sal1.id);
    await place(sal1.id, v200.id);
    provider.next = [{ ok: false, retryable: false, code: "Bad number +77015550001" }];
    await processDueNotifications();
    const n = await prisma.orderNotification.findFirstOrThrow();
    expect(n.status).toBe("FAILED");
    expect(n.lastError).toBe("unknown");
    expect(JSON.stringify(n)).not.toContain("7701555");
  });

  it("records an exception from the provider without its message", async () => {
    const { sal1, v200 } = await setup();
    await recipient(sal1.id);
    await place(sal1.id, v200.id);
    provider.send = async () => { throw new TypeError("token abc123 leaked"); };
    await processDueNotifications();
    const n = await prisma.orderNotification.findFirstOrThrow();
    expect(n.lastError).toBe("exception_TypeError");
    expect(n.status).toBe("PENDING");
  });

  it("marks a branch without a work number: nobody is notified but the request stays", async () => {
    const { sal1, v200 } = await setup();
    await place(sal1.id, v200.id);
    const n = await prisma.orderNotification.findFirstOrThrow();
    expect(n).toMatchObject({ status: "FAILED", lastError: "no_recipient", recipientId: null });
    expect(await prisma.order.count()).toBe(1);
    // number added later: the repeat button creates the notice and removes the obsolete marker
    await recipient(sal1.id);
    const orderId = (await prisma.order.findFirstOrThrow()).id;
    const r = await resendOrderNotifications(orderId);
    expect(r.sent).toBe(1);
    const rows = await prisma.orderNotification.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("SENT");
  });

  it("does not send twice: concurrent workers and repeated enqueues", async () => {
    const { sal1, v200 } = await setup();
    await recipient(sal1.id);
    await place(sal1.id, v200.id);
    const { id, orderId } = await prisma.orderNotification.findFirstOrThrow();
    const results = await Promise.all([processNotification(id), processNotification(id), processNotification(id)]);
    expect(results.filter((r) => r === "sent")).toHaveLength(1);
    expect(provider.sent).toHaveLength(1);
    await prisma.$transaction((tx) => enqueueOrderNotifications(tx, { id: orderId, pharmacyId: sal1.id }));
    expect(await prisma.orderNotification.count()).toBe(1);
  });

  it("manual repeat re-sends only failed notices, never ones already sent", async () => {
    const { sal1, v200 } = await setup();
    await recipient(sal1.id, "+77015550001", "Касса 1");
    await recipient(sal1.id, "+77015550002", "Касса 2");
    await place(sal1.id, v200.id);
    provider.next = [{ ok: true, providerMessageId: "m1" }, { ok: false, retryable: false, code: "rejected" }];
    await processDueNotifications();
    expect(await prisma.orderNotification.count({ where: { status: "FAILED" } })).toBe(1);
    const orderId = (await prisma.order.findFirstOrThrow()).id;
    const [a, b] = await Promise.all([resendOrderNotifications(orderId), resendOrderNotifications(orderId)]);
    expect(a.sent + b.sent).toBe(1); // double click: the failed notice goes out once
    expect(provider.sent).toHaveLength(3); // 2 first sends + exactly 1 repeat
    expect(await prisma.orderNotification.count({ where: { status: "SENT" } })).toBe(2);
    expect(await prisma.order.count()).toBe(1); // no duplicate request
  });

  it("applies delivery receipts idempotently and never moves back", async () => {
    const { sal1, v200 } = await setup();
    await recipient(sal1.id);
    await place(sal1.id, v200.id);
    await processDueNotifications();
    expect(await applyDeliveryReceipt({ providerMessageId: "msg-1", status: "delivered" })).toBe(1);
    expect(await applyDeliveryReceipt({ providerMessageId: "msg-1", status: "delivered" })).toBe(0);
    expect(await applyDeliveryReceipt({ providerMessageId: "msg-1", status: "failed" })).toBe(0);
    const n = await prisma.orderNotification.findFirstOrThrow();
    expect(n.status).toBe("DELIVERED");
    expect(n.deliveredAt).toBeTruthy();
  });

  it("does not queue anything while WhatsApp is off, and the request is still saved", async () => {
    const { sal1, v200 } = await setup();
    setProviderForTests(null);
    await recipient(sal1.id);
    const res = await place(sal1.id, v200.id);
    expect(res.ok).toBe(true);
    expect(await prisma.orderNotification.count()).toBe(0);
  });

  it("does not send a notice for a request whose contacts were erased", async () => {
    const { sal1, v200 } = await setup();
    await recipient(sal1.id);
    await place(sal1.id, v200.id);
    await prisma.order.updateMany({ data: { anonymizedAt: new Date(), customerName: "—", customerPhone: "—" } });
    await processDueNotifications();
    expect(provider.sent).toHaveLength(0);
    expect((await prisma.orderNotification.findFirstOrThrow()).lastError).toBe("order_erased");
  });

  it("rejects closed or unknown branches without creating a request or a notice", async () => {
    const { sal1, v200 } = await setup();
    await recipient(sal1.id);
    await prisma.pharmacy.update({ where: { id: sal1.id }, data: { acceptsOrders: false } });
    const closed = await place(sal1.id, v200.id);
    expect(!closed.ok && closed.status).toBe(409);
    const closedAll = await place(sal1.id, v200.id, { pharmacyId: "does-not-exist" });
    expect(closedAll.ok).toBe(false);
    await prisma.pharmacy.update({ where: { id: sal1.id }, data: { acceptsOrders: true, isActive: false } });
    expect((await place(sal1.id, v200.id)).ok).toBe(false);
    expect(await prisma.order.count()).toBe(0);
    expect(await prisma.orderNotification.count()).toBe(0);
    await prisma.pharmacy.update({ where: { id: sal1.id }, data: { isActive: true } });
  });

  it("requires the consent", async () => {
    const { sal1, v200 } = await setup();
    const res = await place(sal1.id, v200.id, { consent: false });
    expect(!res.ok && res.status).toBe(400);
    expect(await prisma.order.count()).toBe(0);
  });
});

describe("access", () => {
  it("an unauthenticated visitor cannot trigger a send", async () => {
    const { sal1, v200 } = await setup();
    await recipient(sal1.id);
    await place(sal1.id, v200.id);
    provider.next = [{ ok: false, retryable: false, code: "rejected" }];
    await processDueNotifications();
    const sentBefore = provider.sent.length;
    const orderId = (await prisma.order.findFirstOrThrow()).id;
    const res = await resendWhatsappNotices(orderId);
    expect(res.ok).toBe(false);
    expect(provider.sent).toHaveLength(sentBefore);
    expect((await prisma.orderNotification.findFirstOrThrow()).status).toBe("FAILED");
  });

  it("a cashier of another branch has no access to the request", async () => {
    const { sal1, sal2 } = await setup();
    const operator = { id: "u1", roles: ["OPERATOR" as const], pharmacyIds: [sal2.id] };
    expect(canAccessPharmacy(operator, "orders.read", sal2.id)).toBe(true);
    expect(canAccessPharmacy(operator, "orders.read", sal1.id)).toBe(false);
    expect(canAccessPharmacy(operator, "orders.write", sal1.id)).toBe(false);
    expect(canAccessPharmacy(operator, "notifications.manage", sal2.id)).toBe(false);
  });
});
