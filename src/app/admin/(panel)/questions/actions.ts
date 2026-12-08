"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import { guarded, str } from "@/server/admin/guard";
import { done, fail } from "@/server/admin/action-state";
import { QUESTION_STATUS_RU } from "@/lib/question-schema";

const STATUSES = ["NEW", "IN_PROGRESS", "ANSWERED", "CLOSED"] as const;

/** Status and internal note of a question. The audit log gets the status only: no phone, no question text. */
export const updateQuestion = guarded("questions.manage", async (user, id: string, _prev: unknown, fd: FormData) => {
  const status = z.enum(STATUSES).parse(str(fd, "status"));
  const note = str(fd, "staffNote");
  if (note.length > 1000) return fail("Заметка длиннее 1000 символов");
  const q = await prisma.pharmacistQuestion.findUnique({ where: { id }, select: { id: true, status: true, anonymizedAt: true } });
  if (!q) return fail("Вопрос не найден");
  if (q.anonymizedAt) return fail("Данные вопроса обезличены по сроку хранения");
  const handled = status === "ANSWERED" || status === "CLOSED";
  await prisma.pharmacistQuestion.update({
    where: { id },
    data: { status, staffNote: note || null, ...(handled ? { handledById: user.id, handledAt: new Date() } : {}) },
  });
  await audit(user.id, "question.update", "PharmacistQuestion", id, `Вопрос фармацевту: ${QUESTION_STATUS_RU[q.status]} → ${QUESTION_STATUS_RU[status]}`, { from: q.status, to: status });
  revalidatePath(`/admin/questions/${id}`);
  revalidatePath("/admin/questions");
  return done(`Статус: ${QUESTION_STATUS_RU[status]}`);
});
