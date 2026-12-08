"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import { guarded, str } from "@/server/admin/guard";
import { done, fail } from "@/server/admin/action-state";
import { canAccessPharmacy } from "@/server/auth/permissions";
import { AccessDeniedError, requireStaff } from "@/server/auth/session";
import { canTransition, ORDER_STATUSES, ORDER_STATUS_LABELS_RU } from "@/lib/order-status";
import { eraseOrderOnRequest, ordersByPhoneWhere } from "@/server/orders/privacy";
import { pharmacyScope } from "@/server/auth/permissions";
import { maskPhone } from "@/lib/phone";
import { notifyOperators, retryPendingNotifications } from "@/server/orders/notify";
import { resendOrderNotifications } from "@/server/notifications/queue";
import { activeProvider } from "@/server/notifications/registry";

async function loadScoped(user: Parameters<Parameters<typeof guarded>[1]>[0], orderId: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) throw new Error("Заявка не найдена");
  if (!canAccessPharmacy(user, "orders.write", order.pharmacyId)) throw new AccessDeniedError("Заявка другой аптеки");
  return order;
}

export const changeOrderStatus = guarded("orders.write", async (user, orderId: string, _prev: unknown, fd: FormData) => {
  const to = z.enum(ORDER_STATUSES).parse(str(fd, "status"));
  const note = str(fd, "note").slice(0, 500) || null;
  const order = await loadScoped(user, orderId);
  if (!canTransition(order.status, to)) return fail(`Переход «${ORDER_STATUS_LABELS_RU[order.status]}» → «${ORDER_STATUS_LABELS_RU[to]}» недоступен`);
  await prisma.$transaction(async (tx) => {
    // Optimistic check: the status must not have changed since the page was loaded.
    const res = await tx.order.updateMany({ where: { id: order.id, status: order.status }, data: { status: to } });
    if (res.count === 0) throw new Error("Статус уже изменён другим сотрудником — обновите страницу");
    await tx.orderEvent.create({ data: { orderId: order.id, fromStatus: order.status, toStatus: to, adminUserId: user.id, note } });
    await audit(user.id, "order.status", "Order", order.id, `${order.publicId}: ${ORDER_STATUS_LABELS_RU[order.status]} → ${ORDER_STATUS_LABELS_RU[to]}`, { from: order.status, to }, tx);
  });
  revalidatePath(`/admin/orders/${order.id}`);
  return done(`Статус: ${ORDER_STATUS_LABELS_RU[to]}`);
});

export const addOrderNote = guarded("orders.write", async (user, orderId: string, _prev: unknown, fd: FormData) => {
  const body = str(fd, "body");
  if (!body) return fail("Введите текст заметки");
  if (body.length > 1000) return fail("Заметка длиннее 1000 символов");
  const order = await loadScoped(user, orderId);
  await prisma.orderNote.create({ data: { orderId: order.id, adminUserId: user.id, body } });
  await audit(user.id, "order.note", "Order", order.id, `${order.publicId}: служебная заметка`);
  revalidatePath(`/admin/orders/${order.id}`);
  return done("Заметка добавлена");
});

/** Customer asked to delete their data: identity checked by the staff member (docs/privacy/data-requests.md). */
export const eraseOrderData = guarded("orders.erase", async (user, orderId: string, _prev: unknown, fd: FormData) => {
  if (str(fd, "confirm") !== "УДАЛИТЬ") return fail("Для подтверждения введите слово УДАЛИТЬ");
  const res = await eraseOrderOnRequest({ orderId, actorId: user.id, reference: str(fd, "reference") });
  if (!res.ok) return fail(res.error);
  revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath("/admin/orders");
  return done(`Данные покупателя удалены${res.cancelled ? ", заявка отменена" : ""}`);
});

/** Sends the e-mail notice about one request again (it was not sent: SMTP error or the function stopped). */
export const resendOrderNotice = guarded("orders.write", async (user, orderId: string) => {
  const order = await loadScoped(user, orderId);
  if (order.notifiedAt) return fail("Уведомление уже отправлено");
  const ok = await notifyOperators(order.id);
  await audit(user.id, "order.notify", "Order", order.id, `${order.publicId}: повторная отправка уведомления — ${ok ? "отправлено" : "ошибка"}`);
  revalidatePath(`/admin/orders/${order.id}`);
  return ok ? done("Уведомление отправлено") : fail("Не удалось отправить — причина указана в карточке заявки");
});

/**
 * Repeats the WhatsApp notices of one request: failed ones are sent again, numbers added since get their notice, notices
 * already sent are left alone (nobody is notified twice). Checks the staff member's right to this branch on the server.
 */
export const resendWhatsappNotices = guarded("orders.write", async (user, orderId: string) => {
  const order = await loadScoped(user, orderId);
  if (order.anonymizedAt) return fail("Данные заявки удалены — отправлять нечего");
  if (!activeProvider()) return fail("WhatsApp не подключён (WHATSAPP_PROVIDER)");
  const res = await resendOrderNotifications(order.id);
  await audit(user.id, "order.notify", "Order", order.id, `${order.publicId}: повторная отправка WhatsApp — отправлено ${res.sent}, ошибок ${res.failed}`);
  revalidatePath(`/admin/orders/${order.id}`);
  if (!res.requeued && !res.sent) return fail("Нет уведомлений для повторной отправки");
  return res.failed && !res.sent ? fail("Не удалось отправить — причина указана в блоке «WhatsApp-уведомления»") : done(`Отправлено: ${res.sent}`);
});

/** Dashboard button: re-sends all lost notices of the last days (same as the daily cron). */
export const resendLostNotices = guarded("orders.write", async (user) => {
  const res = await retryPendingNotifications(50);
  await audit(user.id, "order.notify", "Order", null, `Повторная отправка уведомлений: ${res.sent} из ${res.tried}`);
  revalidatePath("/admin");
  return res.tried ? done(`Отправлено ${res.sent} из ${res.tried}`) : fail("Нет заявок для повторной отправки или e-mail не настроен");
});

export interface PhoneLookupState {
  ok: boolean;
  message?: string;
  orders?: { id: string; publicId: string; createdAt: string; status: string; phone: string }[];
}

/**
 * Finds a customer's requests by phone number for a request about their data. A POST (server action): the number never
 * appears in the URL, browser history or request logs. The audit log records that a search was made, not the number.
 */
export async function findOrdersByPhone(_prev: PhoneLookupState, fd: FormData): Promise<PhoneLookupState> {
  let user;
  try {
    user = await requireStaff("orders.contacts");
  } catch (e) {
    if (e instanceof AccessDeniedError) return { ok: false, message: e.message };
    throw e;
  }
  const where = ordersByPhoneWhere(str(fd, "phone").slice(0, 40));
  if (!where) return { ok: false, message: "Введите номер телефона Казахстана" };
  const scope = pharmacyScope(user, "orders.contacts");
  const found = await prisma.order.findMany({
    where: { ...where, ...(scope === "all" ? {} : { pharmacyId: { in: scope } }) },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { id: true, publicId: true, createdAt: true, status: true, customerPhone: true },
  });
  await audit(user.id, "order.lookup", "Order", null, `Поиск заявок по телефону: найдено ${found.length}`);
  return {
    ok: true,
    message: found.length ? `Найдено заявок: ${found.length}` : "Заявок с этим номером нет",
    orders: found.map((o) => ({ id: o.id, publicId: o.publicId, createdAt: o.createdAt.toISOString(), status: ORDER_STATUS_LABELS_RU[o.status], phone: maskPhone(o.customerPhone) })),
  };
}
