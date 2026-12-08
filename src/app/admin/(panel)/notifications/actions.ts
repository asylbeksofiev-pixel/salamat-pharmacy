"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import { guarded, str } from "@/server/admin/guard";
import { done, fail } from "@/server/admin/action-state";
import { normalizeKzPhone } from "@/lib/phone";

// The audit log gets the recipient's label and branch, never the number.

export const addRecipient = guarded("notifications.manage", async (user, _prev: unknown, fd: FormData) => {
  const pharmacyId = z.string().min(1, "Выберите аптеку").max(40).parse(str(fd, "pharmacyId"));
  const label = z.string().min(1, "Укажите название (например, «Касса 1»)").max(60).parse(str(fd, "label"));
  const phone = normalizeKzPhone(str(fd, "phone"));
  if (!phone) return fail("Введите номер WhatsApp в формате +7 7XX XXX XX XX");
  const pharmacy = await prisma.pharmacy.findUnique({ where: { id: pharmacyId }, select: { code: true } });
  if (!pharmacy) return fail("Аптека не найдена");
  if (await prisma.branchNotificationRecipient.findUnique({ where: { pharmacyId_phone: { pharmacyId, phone } }, select: { id: true } })) return fail("Этот номер уже добавлен для этой аптеки");
  const r = await prisma.branchNotificationRecipient.create({ data: { pharmacyId, label, phone } });
  await audit(user.id, "recipient.create", "BranchNotificationRecipient", r.id, `Добавлен получатель WhatsApp «${label}» (${pharmacy.code})`);
  revalidatePath("/admin/notifications");
  return done("Получатель добавлен");
});

export const setRecipientActive = guarded("notifications.manage", async (user, id: string, active: boolean) => {
  const r = await prisma.branchNotificationRecipient.findUnique({ where: { id }, include: { pharmacy: { select: { code: true } } } });
  if (!r) return fail("Получатель не найден");
  await prisma.branchNotificationRecipient.update({ where: { id }, data: { isActive: active } });
  await audit(user.id, "recipient.update", "BranchNotificationRecipient", id, `${active ? "Включён" : "Отключён"} получатель WhatsApp «${r.label}» (${r.pharmacy.code})`);
  revalidatePath("/admin/notifications");
  return done(active ? "Получатель включён" : "Получатель отключён");
});

export const deleteRecipient = guarded("notifications.manage", async (user, id: string) => {
  const r = await prisma.branchNotificationRecipient.findUnique({ where: { id }, include: { pharmacy: { select: { code: true } } } });
  if (!r) return fail("Получатель не найден");
  await prisma.branchNotificationRecipient.delete({ where: { id } });
  await audit(user.id, "recipient.delete", "BranchNotificationRecipient", id, `Удалён получатель WhatsApp «${r.label}» (${r.pharmacy.code})`);
  revalidatePath("/admin/notifications");
  return done("Получатель удалён");
});
