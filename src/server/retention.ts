import "server-only";
import { prisma } from "./db";
import { getSettings } from "./settings";
import { ACTIVE_ORDER_STATUSES, scrubOrders } from "./orders/privacy";
import { releaseExpiredPickupCodes, revokePickupCode } from "./orders/pickup";
import { anonymizeOldQuestions } from "./questions";

const BATCH = 500;

/**
 * Daily retention job (cron /api/cron/retention, or `npm run orders:anonymize`). Contains no personal data in the result.
 * 1. Completed/cancelled requests older than retention.orderPiiDays: contacts, notes and status comments removed.
 * 2. Unfinished requests: only when SALAMAT has approved a term (retention.activeOrderDays) — cancelled and anonymised
 *    after that many days without changes. Without an approved term nothing happens to them (see retentionRisk()).
 * 3. Questions to a pharmacist (product page) not changed for retention.orderPiiDays: phone, name and text removed.
 * 4. Technical tables: rate-limit buckets older than 2 days, expired staff sessions.
 */
export async function runRetention(): Promise<{ anonymized: number; days: number; activeExpired: number; activeDays: number | null; questions: number }> {
  const settings = await getSettings();
  const days = settings.retention.orderPiiDays;
  const activeDays = settings.retention.activeOrderDays ?? null;

  let anonymized = 0;
  for (;;) {
    const ids = await prisma.order.findMany({
      where: { status: { in: ["COMPLETED", "CANCELLED"] }, updatedAt: { lt: new Date(Date.now() - days * 86400_000) }, anonymizedAt: null },
      select: { id: true },
      take: BATCH,
    });
    if (!ids.length) break;
    anonymized += await prisma.$transaction((tx) => scrubOrders(tx, ids.map((i) => i.id), "retention"));
    if (ids.length < BATCH) break;
  }

  let activeExpired = 0;
  if (activeDays !== null && activeDays > 0) {
    for (;;) {
      const stale = await prisma.order.findMany({
        where: { status: { in: [...ACTIVE_ORDER_STATUSES] }, updatedAt: { lt: new Date(Date.now() - activeDays * 86400_000) }, anonymizedAt: null },
        select: { id: true, status: true },
        take: BATCH,
      });
      if (!stale.length) break;
      await prisma.$transaction(async (tx) => {
        for (const o of stale) {
          // Only if the status has not changed since it was read (an operator may be working on it right now).
          const res = await tx.order.updateMany({ where: { id: o.id, status: o.status }, data: { status: "CANCELLED" } });
          if (res.count) {
            await tx.orderEvent.create({ data: { orderId: o.id, fromStatus: o.status, toStatus: "CANCELLED" } });
            await revokePickupCode(tx, [o.id], "cancelled");
          }
        }
        activeExpired += await scrubOrders(tx, stale.map((o) => o.id), "retention");
      });
      if (stale.length < BATCH) break;
    }
  }

  let questions = 0;
  for (;;) {
    const n = await anonymizeOldQuestions(days);
    questions += n;
    if (n < 1000) break;
  }
  if (questions) await prisma.auditLog.create({ data: { action: "questions.anonymize", entityType: "PharmacistQuestion", summary: `Обезличено вопросов фармацевту: ${questions} (старше ${days} дн.)` } });

  // Expired pickup codes free their 6 digits for later orders (the barcode keeps saying "expired").
  await releaseExpiredPickupCodes();
  await prisma.rateLimitBucket.deleteMany({ where: { windowStart: { lt: new Date(Date.now() - 2 * 86400_000) } } });
  await prisma.adminSession.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  if (anonymized) await prisma.auditLog.create({ data: { action: "orders.anonymize", entityType: "Order", summary: `Обезличено завершённых и отменённых заявок: ${anonymized} (старше ${days} дн.)` } });
  if (activeExpired) {
    await prisma.auditLog.create({ data: { action: "orders.anonymize", entityType: "Order", summary: `Отменено и обезличено незавершённых заявок: ${activeExpired} (без изменений дольше ${activeDays} дн.)` } });
  }
  return { anonymized, days, activeExpired, activeDays, questions };
}

/**
 * For the dashboard: unfinished requests that keep contacts longer than the term for finished ones.
 * While no term for unfinished requests is approved, this number only grows.
 */
export async function retentionRisk(): Promise<{ activeOrderDays: number | null; orderPiiDays: number; unfinishedOlderThanPiiDays: number }> {
  const settings = await getSettings();
  const unfinishedOlderThanPiiDays = await prisma.order.count({
    where: { status: { in: [...ACTIVE_ORDER_STATUSES] }, anonymizedAt: null, updatedAt: { lt: new Date(Date.now() - settings.retention.orderPiiDays * 86400_000) } },
  });
  return { activeOrderDays: settings.retention.activeOrderDays ?? null, orderPiiDays: settings.retention.orderPiiDays, unfinishedOlderThanPiiDays };
}
