// The customer's own orders (this browser only, see owner.ts) and "Repeat order": which lines can go back to the cart.
// The cart re-checks everything on the server (/api/cart/quote): price, stock and whether the product is still sold.
import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { isCatalogId } from "../catalog-items";

export interface RepeatLine {
  /** Cart id: ProductVariant id or catalogue product id (as in the cart store). */
  variantId: string;
  name: string;
  quantity: number;
}

export interface RepeatPlan {
  lines: RepeatLine[];
  /** Lines that cannot be found in the catalogue any more (shown to the customer by name). */
  missing: string[];
}

type ItemForRepeat = { variantId: string | null; catalogItemId: string | null; skuSnapshot: string | null; nameSnapshot: string; quantity: number };

/**
 * Catalogue product ids for articles that belong to exactly one product (orders placed before OrderItem.catalogItemId
 * existed kept only the article). An article shared by several products is not guessed.
 */
async function catalogIdsByUniqueArticle(articles: string[]): Promise<Map<string, string>> {
  const list = Array.from(new Set(articles.map((a) => a.trim()).filter(Boolean))).slice(0, 100);
  if (!list.length) return new Map();
  try {
    const rows = await prisma.$queryRaw<{ article: string; id: string }[]>`
      SELECT btrim(p."article") AS "article", min(p."id")::text AS "id"
      FROM "public"."pharmacy_products" p
      WHERE btrim(p."article") IN (${Prisma.join(list)})
      GROUP BY btrim(p."article")
      HAVING count(*) = 1`;
    return new Map(rows.map((r) => [r.article, r.id]));
  } catch {
    return new Map(); // no catalogue table (local setups without it)
  }
}

/** Turns order lines into cart lines. Quantities are capped by the cart limit; duplicates are merged. */
export async function planRepeat(items: ItemForRepeat[], maxQtyPerLine: number): Promise<RepeatPlan> {
  const articles = items.filter((i) => !i.variantId && !i.catalogItemId && i.skuSnapshot && !i.skuSnapshot.startsWith("#")).map((i) => i.skuSnapshot!);
  const byArticle = await catalogIdsByUniqueArticle(articles);
  const merged = new Map<string, RepeatLine>();
  const missing: string[] = [];
  for (const i of items) {
    let id: string | null = i.variantId ?? i.catalogItemId ?? null;
    if (!id && i.skuSnapshot?.startsWith("#") && isCatalogId(i.skuSnapshot.slice(1))) id = i.skuSnapshot.slice(1);
    if (!id && i.skuSnapshot) id = byArticle.get(i.skuSnapshot.trim()) ?? null;
    if (!id) {
      missing.push(i.nameSnapshot);
      continue;
    }
    const prev = merged.get(id);
    const quantity = Math.min(maxQtyPerLine, (prev?.quantity ?? 0) + Math.max(1, i.quantity));
    merged.set(id, { variantId: id, name: i.nameSnapshot.slice(0, 300), quantity });
  }
  return { lines: [...merged.values()], missing };
}
