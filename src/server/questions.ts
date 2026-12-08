// "Ask a pharmacist": questions about a product left on its page. Staff call the customer back; the site never writes
// an answer itself. The product is looked up on the server (its name is saved as staff saw it on the site), the
// phone is normalised, submissions are rate-limited per client and the consent version is stored with the question.
import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { env } from "./env";
import { getSettings } from "./settings";
import { rateLimit } from "./rate-limit";
import { getCatalogItem, isCatalogId } from "./catalog-items";
import { normalizeKzPhone } from "@/lib/phone";
import { questionRequestSchema } from "@/lib/question-schema";

export type CreateQuestionResult =
  | { ok: true; id: string }
  | { ok: false; status: 400; errors: Record<string, string> }
  | { ok: false; status: 404; code: "productMissing" }
  | { ok: false; status: 429; code: "rateLimited" };

interface ProductRef {
  variantId: string | null;
  catalogItemId: string | null;
  name: string;
  article: string | null;
}

/** The product the question is about, only if it is shown on the site. */
async function findProduct(ref: string): Promise<ProductRef | null> {
  if (isCatalogId(ref)) {
    const item = await getCatalogItem(ref);
    return item ? { variantId: null, catalogItemId: item.id, name: item.name, article: item.article ?? null } : null;
  }
  const v = await prisma.productVariant.findFirst({
    where: { id: ref, isActive: true, product: { publicationStatus: "PUBLISHED" }, ...(env.showDemoData ? {} : { OR: [{ sourceId: null }, { source: { isDemo: false } }] }) },
    select: { id: true, fullName: true, salamatSku: true },
  });
  return v ? { variantId: v.id, catalogItemId: null, name: v.fullName, article: v.salamatSku } : null;
}

export async function createQuestion(raw: unknown, clientHash: string): Promise<CreateQuestionResult> {
  const parsed = questionRequestSchema.safeParse(raw);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0] ?? "form");
      if (!errors[field]) errors[field] = issue.message.length < 40 ? issue.message : "generic";
    }
    return { ok: false, status: 400, errors };
  }
  const input = parsed.data;
  const phone = normalizeKzPhone(input.phone);
  if (!phone) return { ok: false, status: 400, errors: { phone: "phoneInvalid" } };

  const [shortOk, dayOk] = await Promise.all([rateLimit(`question:10m:${clientHash}`, 3, 600), rateLimit(`question:1d:${clientHash}`, 10, 86400)]);
  if (!shortOk || !dayOk) return { ok: false, status: 429, code: "rateLimited" };

  const product = await findProduct(input.productRef);
  if (!product) return { ok: false, status: 404, code: "productMissing" };
  const settings = await getSettings();
  const created = await prisma.pharmacistQuestion.create({
    data: {
      variantId: product.variantId,
      catalogItemId: product.catalogItemId,
      productName: product.name.slice(0, 300),
      productArticle: product.article?.slice(0, 80) ?? null,
      topic: input.topic,
      question: input.question,
      customerName: input.name || null,
      customerPhone: phone,
      locale: input.locale,
      consentAt: new Date(),
      consentVersion: settings.checkout.consentVersion,
      clientIpHash: clientHash,
    },
    select: { id: true },
  });
  return { ok: true, id: created.id };
}

const REMOVED = "[текст удалён: истёк срок хранения]";

/**
 * Retention: questions not changed for `days` lose the phone, name, question text and staff note (the product and
 * topic stay for statistics). Unfinished ones are closed. Returns how many were anonymised.
 */
export async function anonymizeOldQuestions(days: number, now = new Date()): Promise<number> {
  const where: Prisma.PharmacistQuestionWhereInput = { anonymizedAt: null, updatedAt: { lt: new Date(now.getTime() - days * 86400_000) } };
  const ids = (await prisma.pharmacistQuestion.findMany({ where, select: { id: true }, take: 1000 })).map((q) => q.id);
  if (!ids.length) return 0;
  // Ids first: closing a question changes updatedAt, so a second filter by date would miss it.
  const [, res] = await prisma.$transaction([
    prisma.pharmacistQuestion.updateMany({ where: { id: { in: ids }, status: { in: ["NEW", "IN_PROGRESS"] } }, data: { status: "CLOSED" } }),
    prisma.pharmacistQuestion.updateMany({ where: { id: { in: ids } }, data: { customerName: null, customerPhone: "—", question: REMOVED, staffNote: null, clientIpHash: null, anonymizedAt: now } }),
  ]);
  return res.count;
}
