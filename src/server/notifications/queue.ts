// Outbox of notices about requests. The request and its notification rows are saved in one transaction, so a saved
// request always has its notices queued; sending happens afterwards and may fail without affecting the request.
//
// Rules:
// - one row per (request, event, recipient): `dedupeKey` is unique, so enqueueing twice never creates a second notice;
// - a row is claimed with a conditional UPDATE (PENDING → SENDING) before the provider is called: two workers, a double
//   click on "repeat" or a cron run overlapping a user action cannot send the same notice twice;
// - a failed attempt schedules the next one (BACKOFF_MINUTES) until MAX_ATTEMPTS, then the row is FAILED and shown in
//   the admin panel with a repeat button; a permanent error (retryable: false) fails at once;
// - nothing stored or logged contains a phone number, message text, token or a vendor's free-form error text.
import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { env } from "../env";
import { logEvent } from "../log";
import { buildOrderMessage } from "./message";
import type { DeliveryReceipt, SendResult } from "./provider";
import { activeProvider } from "./registry";

export const EVENT_ORDER_CREATED = "ORDER_CREATED";
export const MAX_ATTEMPTS = 5;
/** Delay before attempt 2, 3, 4, 5 (index = attempts already made − 1). */
export const BACKOFF_MINUTES = [1, 5, 15, 60];
/** A notice stuck in SENDING longer than this is considered abandoned (the function was cut off) and may be retried. */
export const SENDING_STALE_MINUTES = 5;
const SEND_TIMEOUT_MS = 20_000;

type Db = Prisma.TransactionClient | typeof prisma;

export function nextDelayMs(attemptsMade: number): number {
  return (BACKOFF_MINUTES[Math.min(attemptsMade, BACKOFF_MINUTES.length) - 1] ?? BACKOFF_MINUTES.at(-1)!) * 60_000;
}

/** Keeps only a short technical code: vendor text may quote numbers or message content. */
export function safeCode(code: unknown): string {
  const s = typeof code === "string" ? code : "unknown";
  return /^[A-Za-z0-9_.:-]{1,60}$/.test(s) ? s : "unknown";
}

/**
 * Queues the notices of a new request: one per active work number of the branch. A branch without numbers gets one
 * FAILED row "no_recipient" so the admin panel shows why nobody was notified. Does nothing when no provider is usable
 * (WhatsApp off). Safe to call again: existing rows are kept.
 */
export async function enqueueOrderNotifications(db: Db, order: { id: string; pharmacyId: string }): Promise<number> {
  const provider = activeProvider();
  if (!provider) return 0;
  const recipients = await db.branchNotificationRecipient.findMany({ where: { pharmacyId: order.pharmacyId, isActive: true }, select: { id: true, label: true } });
  const rows: Prisma.OrderNotificationCreateManyInput[] = recipients.length
    ? recipients.map((r) => ({
        orderId: order.id,
        recipientId: r.id,
        recipientLabel: r.label,
        event: EVENT_ORDER_CREATED,
        dedupeKey: `${order.id}:${EVENT_ORDER_CREATED}:${r.id}`,
        provider: provider.name,
      }))
    : [{ orderId: order.id, event: EVENT_ORDER_CREATED, dedupeKey: `${order.id}:${EVENT_ORDER_CREATED}:none`, provider: provider.name, status: "FAILED" as const, lastError: "no_recipient" }];
  const res = await db.orderNotification.createMany({ data: rows, skipDuplicates: true });
  return res.count;
}

type Outcome = "sent" | "retry" | "failed" | "skipped";

/** Sends one notice if it is due. Returns "skipped" when another worker holds it or it is not due. Never throws. */
export async function processNotification(id: string, now = new Date()): Promise<Outcome> {
  const provider = activeProvider();
  if (!provider) return "skipped";
  const staleBefore = new Date(now.getTime() - SENDING_STALE_MINUTES * 60_000);
  // The claim: only one caller gets count 1.
  const claim = await prisma.orderNotification.updateMany({
    where: { id, OR: [{ status: "PENDING", nextAttemptAt: { lte: now } }, { status: "SENDING", lastAttemptAt: { lt: staleBefore } }] },
    data: { status: "SENDING", attempts: { increment: 1 }, lastAttemptAt: now, provider: provider.name },
  });
  if (claim.count === 0) return "skipped";

  const n = await prisma.orderNotification.findUniqueOrThrow({
    where: { id },
    include: {
      recipient: { select: { phone: true, isActive: true } },
      order: { include: { pharmacy: { select: { name: true, addressRu: true } }, items: { orderBy: { id: "asc" }, select: { nameSnapshot: true, skuSnapshot: true, quantity: true, unitPriceKzt: true } } } },
    },
  });

  let result: SendResult;
  if (!n.recipient || !n.recipient.isActive) result = { ok: false, retryable: false, code: "recipient_removed" };
  else if (n.order.anonymizedAt) result = { ok: false, retryable: false, code: "order_erased" };
  else {
    try {
      const text = buildOrderMessage(n.order, env.appUrl);
      result = await withTimeout(provider.send({ to: n.recipient.phone, text, idempotencyKey: n.id }), SEND_TIMEOUT_MS);
    } catch (e) {
      // Only the error class: the message may contain the number or the text.
      result = { ok: false, retryable: true, code: `exception_${safeCode((e as Error).name)}` };
    }
  }

  const done = new Date();
  let outcome: Outcome;
  let data: Prisma.OrderNotificationUpdateManyMutationInput;
  if (result.ok) {
    outcome = "sent";
    data = { status: "SENT", sentAt: done, providerMessageId: result.providerMessageId ? result.providerMessageId.slice(0, 200) : null, lastError: null };
  } else if (result.retryable && n.attempts < MAX_ATTEMPTS) {
    outcome = "retry";
    data = { status: "PENDING", nextAttemptAt: new Date(done.getTime() + nextDelayMs(n.attempts)), lastError: safeCode(result.code) };
  } else {
    outcome = "failed";
    data = { status: "FAILED", lastError: safeCode(result.code) };
  }
  // Conditional: a delivery receipt or another worker may have moved the row meanwhile.
  await prisma.orderNotification.updateMany({ where: { id, status: "SENDING" }, data });
  logEvent(outcome === "sent" ? "info" : "warn", `order_notification_${outcome}`, { notificationId: id, attempt: n.attempts, provider: provider.name, code: result.ok ? null : safeCode(result.code) });
  return outcome;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error("timeout"), { name: "Timeout" })), ms);
    p.then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); },
    );
  });
}

function dueWhere(now: Date, orderId?: string): Prisma.OrderNotificationWhereInput {
  const stale = new Date(now.getTime() - SENDING_STALE_MINUTES * 60_000);
  return {
    ...(orderId ? { orderId } : {}),
    OR: [{ status: "PENDING", nextAttemptAt: { lte: now } }, { status: "SENDING", lastAttemptAt: { lt: stale } }],
  };
}

/** Sends everything that is due (cron and "after the request is saved"). Stops at the time budget. */
export async function processDueNotifications(opts: { orderId?: string; limit?: number; budgetMs?: number } = {}): Promise<{ tried: number; sent: number }> {
  if (!activeProvider()) return { tried: 0, sent: 0 };
  const started = Date.now();
  const due = await prisma.orderNotification.findMany({ where: dueWhere(new Date(), opts.orderId), select: { id: true }, orderBy: { nextAttemptAt: "asc" }, take: opts.limit ?? 50 });
  let tried = 0;
  let sent = 0;
  for (const d of due) {
    if (Date.now() - started > (opts.budgetMs ?? 40_000)) break;
    const o = await processNotification(d.id);
    if (o !== "skipped") tried += 1;
    if (o === "sent") sent += 1;
  }
  return { tried, sent };
}

/**
 * Manual repeat for one request (admin button): creates rows for numbers added since, turns FAILED rows back to
 * PENDING and sends. Rows already SENT or DELIVERED are never touched, so a cashier is not notified twice.
 * Pressing it twice at once is harmless (conditional updates + the claim in processNotification).
 */
export async function resendOrderNotifications(orderId: string): Promise<{ requeued: number; sent: number; failed: number }> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, pharmacyId: true } });
  if (!order || !activeProvider()) return { requeued: 0, sent: 0, failed: 0 };
  const created = await prisma.$transaction(async (tx) => {
    const hasRecipients = (await tx.branchNotificationRecipient.count({ where: { pharmacyId: order.pharmacyId, isActive: true } })) > 0;
    // The "nobody to notify" marker is obsolete once a number exists.
    if (hasRecipients) await tx.orderNotification.deleteMany({ where: { orderId, recipientId: null, lastError: "no_recipient", status: "FAILED" } });
    return enqueueOrderNotifications(tx, order);
  });
  const requeue = await prisma.orderNotification.updateMany({
    where: { orderId, status: "FAILED", recipientId: { not: null } },
    data: { status: "PENDING", nextAttemptAt: new Date(), attempts: 0, lastError: null },
  });
  const ids = await prisma.orderNotification.findMany({ where: { orderId, status: "PENDING" }, select: { id: true } });
  let sent = 0;
  let failed = 0;
  for (const { id } of ids) {
    const o = await processNotification(id);
    if (o === "sent") sent += 1;
    if (o === "failed" || o === "retry") failed += 1;
  }
  return { requeued: requeue.count + created, sent, failed };
}

/** Applies a delivery status from the vendor. Idempotent; never moves a notice backwards. Returns rows changed. */
export async function applyDeliveryReceipt(r: DeliveryReceipt): Promise<number> {
  if (!r.providerMessageId) return 0;
  if (r.status === "delivered") {
    const res = await prisma.orderNotification.updateMany({ where: { providerMessageId: r.providerMessageId, status: "SENT" }, data: { status: "DELIVERED", deliveredAt: new Date() } });
    return res.count;
  }
  const res = await prisma.orderNotification.updateMany({ where: { providerMessageId: r.providerMessageId, status: { in: ["SENT"] } }, data: { status: "FAILED", lastError: `delivery_${safeCode(r.code ?? "failed")}`.slice(0, 60) } });
  return res.count;
}

/** Summary for the dashboard: how many notices need attention. */
export async function notificationProblems(pharmacyIds: "all" | string[]): Promise<number> {
  return prisma.orderNotification.count({ where: { status: "FAILED", ...(pharmacyIds === "all" ? {} : { order: { pharmacyId: { in: pharmacyIds } } }) } });
}
