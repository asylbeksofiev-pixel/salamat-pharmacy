import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { env } from "../env";
import { logEvent } from "../log";

/** True when SMTP and at least one operator address are configured. */
export function emailConfigured(): boolean {
  return !!(env.smtp.host && env.smtp.from && env.operatorEmails.length);
}

/** A notice is sent right after the request is saved (after()); one still missing after this delay counts as lost. */
const LOST_AFTER_MINUTES = 10;
/** Older new requests are not re-announced by e-mail: the dashboard shows them anyway. */
const RETRY_WITHIN_DAYS = 3;

/** New requests whose e-mail notice was not sent (SMTP error, no SMTP, or the function stopped before sending). */
export function pendingNotificationWhere(now = new Date()): Prisma.OrderWhereInput {
  return {
    status: "NEW",
    notifiedAt: null,
    anonymizedAt: null,
    createdAt: { lt: new Date(now.getTime() - LOST_AFTER_MINUTES * 60_000), gt: new Date(now.getTime() - RETRY_WITHIN_DAYS * 86400_000) },
  };
}

/**
 * Sends a short notice to operators. Contains the order number, pharmacy, the item names and a link to the admin
 * panel, but no customer name, phone or comment: operators open the order in the admin panel to see contacts.
 * Never throws: the result is written to the order (notifiedAt or notifyError) and to the log (without personal data).
 */
export async function notifyOperators(orderId: string): Promise<boolean> {
  if (!emailConfigured()) {
    await prisma.order.update({ where: { id: orderId }, data: { notifyError: "e-mail не настроен" } });
    logEvent("warn", "order_notify_skipped", { orderId, reason: "email_not_configured" });
    return false;
  }
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { pharmacy: { select: { addressRu: true } }, items: { select: { nameSnapshot: true, quantity: true } } },
  });
  if (!order) return false;
  try {
    const nodemailer = await import("nodemailer");
    const transport = nodemailer.createTransport({
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.secure,
      auth: env.smtp.user ? { user: env.smtp.user, pass: env.smtp.password } : undefined,
      // The function that sends the notice has a limited lifetime: fail fast instead of being cut off silently.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
    const lines = order.items.map((i) => `• ${i.nameSnapshot} × ${i.quantity}`).join("\n");
    await transport.sendMail({
      from: env.smtp.from,
      to: env.operatorEmails,
      subject: `Новая заявка ${order.publicId} — ${order.pharmacy.addressRu}`,
      text: [
        `Новая заявка ${order.publicId}`,
        `Аптека: ${order.pharmacy.addressRu}`,
        `Позиций: ${order.items.length}`,
        lines,
        "",
        `Открыть в админ-панели: ${env.appUrl}/admin/orders/${order.id}`,
        "Контакты покупателя доступны в админ-панели уполномоченным сотрудникам.",
      ].join("\n"),
    });
    await prisma.order.update({ where: { id: orderId }, data: { notifiedAt: new Date(), notifyError: null } });
    logEvent("info", "order_notified", { orderId });
    return true;
  } catch (e) {
    const err = e as Error & { code?: string; responseCode?: number };
    // The SMTP server's text may quote addresses: staff see it in the admin panel, logs get only the error code.
    await prisma.order.update({
      where: { id: orderId },
      data: { notifyError: `ошибка отправки e-mail: ${err.message}`.slice(0, 300) },
    });
    logEvent("error", "order_notify_failed", { orderId, code: err.code ?? null, responseCode: err.responseCode ?? null });
    return false;
  }
}

/** Re-sends lost notices (daily cron and the dashboard button). Returns how many were tried and sent. */
export async function retryPendingNotifications(limit = 20): Promise<{ tried: number; sent: number }> {
  if (!emailConfigured()) return { tried: 0, sent: 0 };
  const pending = await prisma.order.findMany({ where: pendingNotificationWhere(), select: { id: true }, orderBy: { createdAt: "asc" }, take: limit });
  let sent = 0;
  for (const o of pending) if (await notifyOperators(o.id)) sent += 1;
  return { tried: pending.length, sent };
}
