// Personal data in requests: anonymisation (by retention term or on the customer's request) and lookup by phone.
// Contact data lives in Order (name, phone, comment, delivery address, recipient's name and phone, IP hash, the
// browser key hash of the order history) and can also be copied by staff into
// order notes and status comments, so anonymisation clears those texts too. The composition of the request, prices
// and the status history (who/when) stay for accounting.
import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { audit } from "../audit";
import { normalizeKzPhone } from "@/lib/phone";
import { revokePickupCode } from "./pickup";

export const ACTIVE_ORDER_STATUSES = ["NEW", "PROCESSING", "CONFIRMED", "READY"] as const;

const REMOVED_NOTE: Record<"retention" | "request", string> = {
  retention: "[текст удалён: истёк срок хранения]",
  request: "[текст удалён по запросу покупателя]",
};

/** Removes contact data from the given requests (inside the caller's transaction). Returns how many were changed. */
export async function scrubOrders(tx: Prisma.TransactionClient, orderIds: string[], reason: "retention" | "request"): Promise<number> {
  if (!orderIds.length) return 0;
  const res = await tx.order.updateMany({
    where: { id: { in: orderIds }, anonymizedAt: null },
    // The recipient of an order for a loved one and the link to the customer's browser (order history) go too.
    data: { customerName: "—", customerPhone: "—", customerComment: null, deliveryAddress: null, recipientName: null, recipientPhone: null, ownerKeyHash: null, clientIpHash: null, anonymizedAt: new Date() },
  });
  await tx.orderNote.updateMany({ where: { orderId: { in: orderIds } }, data: { body: REMOVED_NOTE[reason] } });
  // Pickup codes of anonymised requests never work again (the request is finished or cancelled by now).
  await revokePickupCode(tx, orderIds, "anonymized");
  await tx.orderEvent.updateMany({ where: { orderId: { in: orderIds }, note: { not: null } }, data: { note: null } });
  return res.count;
}

/** Prisma filter for requests left with this phone number (any spelling of a Kazakhstan number), or null. */
export function ordersByPhoneWhere(typed: string): Prisma.OrderWhereInput | null {
  const phone = normalizeKzPhone(typed);
  // A data request may come from the recipient of an order placed for them, too.
  return phone ? { OR: [{ customerPhone: phone }, { recipientPhone: phone }] } : null;
}

/** A reference to the customer's request goes into the audit log: it must not itself be personal data. */
function referenceProblem(reference: string): string | null {
  if (!reference.trim()) return "Укажите номер или дату обращения";
  if (reference.length > 120) return "Слишком длинная ссылка на обращение";
  if (/\d[\d\s()+-]{8,}\d/.test(reference) || /@/.test(reference)) return "Не указывайте телефон или e-mail — только номер и дату обращения";
  return null;
}

export type EraseResult = { ok: true; publicId: string; cancelled: boolean } | { ok: false; error: string };

/**
 * Customer asked to delete their data (identity checked by staff, docs/privacy/data-requests.md): removes contacts,
 * notes and comments of one request, cancels it if it is unfinished, and records the reference in the audit log.
 */
export async function eraseOrderOnRequest(o: { orderId: string; actorId: string | null; reference: string }): Promise<EraseResult> {
  const problem = referenceProblem(o.reference);
  if (problem) return { ok: false, error: problem };
  const order = await prisma.order.findUnique({ where: { id: o.orderId }, select: { id: true, publicId: true, status: true, anonymizedAt: true } });
  if (!order) return { ok: false, error: "Заявка не найдена" };
  if (order.anonymizedAt) return { ok: false, error: "Данные этой заявки уже обезличены" };
  const cancel = (ACTIVE_ORDER_STATUSES as readonly string[]).includes(order.status);
  await prisma.$transaction(async (tx) => {
    if (cancel) {
      await tx.order.update({ where: { id: order.id }, data: { status: "CANCELLED" } });
      await tx.orderEvent.create({ data: { orderId: order.id, fromStatus: order.status, toStatus: "CANCELLED", adminUserId: o.actorId } });
      await revokePickupCode(tx, [order.id], "cancelled");
    }
    await scrubOrders(tx, [order.id], "request");
    await audit(o.actorId, "order.erase", "Order", order.id, `${order.publicId}: данные покупателя удалены по обращению «${o.reference.trim()}»${cancel ? ", заявка отменена" : ""}`, undefined, tx);
  });
  return { ok: true, publicId: order.publicId, cancelled: cancel };
}
