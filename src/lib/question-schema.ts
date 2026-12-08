import { z } from "zod";
import { locales } from "./i18n/config";

/** What the customer asks about: product facts only — never a diagnosis or treatment choice. */
export const QUESTION_TOPICS = ["composition", "usage", "characteristics", "other"] as const;
export type QuestionTopic = (typeof QUESTION_TOPICS)[number];

export const QUESTION_MAX = 1000;

export const questionRequestSchema = z.object({
  /** ProductVariant id (cuid) or catalogue product id (digits); the server looks the product up itself. */
  productRef: z.string().trim().min(1, "productMissing").max(40, "productMissing"),
  topic: z.enum(QUESTION_TOPICS, { error: "topicRequired" }),
  question: z.string().trim().min(1, "questionRequired").max(QUESTION_MAX, "questionTooLong"),
  name: z.string().trim().max(80, "nameTooLong").optional().default(""),
  phone: z.string().trim().min(1, "phoneRequired").max(40, "phoneInvalid"),
  consent: z.literal(true, { error: "consentRequired" }),
  locale: z.enum(locales).default("ru"),
});

export type QuestionRequest = z.infer<typeof questionRequestSchema>;

export const QUESTION_STATUS_RU = {
  NEW: "Новый",
  IN_PROGRESS: "В работе",
  ANSWERED: "Ответили",
  CLOSED: "Закрыт",
} as const;

export const QUESTION_TOPIC_RU: Record<QuestionTopic, string> = {
  composition: "Состав",
  usage: "Применение",
  characteristics: "Характеристики",
  other: "Другое",
};
