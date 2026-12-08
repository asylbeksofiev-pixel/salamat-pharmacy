// Who may see a customer's order history and track an order: only the browser the orders were placed from.
// There are no customer accounts and no SMS codes yet, so a phone number never opens anything: whoever knows a phone
// number or an order number must not see someone else's medicines. Instead /api/orders keeps a random 256-bit key in
// an httpOnly cookie of this browser and stores only its HMAC in Order.ownerKeyHash. The history page lists orders
// with the same key; the key cannot be guessed, read by page scripts, or derived from the order.
// The older per-order cookie (access.ts, 7 days) keeps working for orders placed before the key existed.
import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import type { Prisma } from "@prisma/client";
import { serverSecret } from "../secret";
import { env } from "../env";
import { ORDER_COOKIE_PREFIX } from "./constants";
import { canViewOrder } from "./access";

export const OWNER_COOKIE = "salamat_customer";
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;
const PUBLIC_ID_RE = /^S-[2-9A-Z]{4}-[2-9A-Z]{4}$/;

export function newOwnerKey(): string {
  return randomBytes(32).toString("base64url");
}

export function isOwnerKey(value: unknown): value is string {
  return typeof value === "string" && KEY_RE.test(value);
}

export function ownerKeyHash(key: string): string {
  return createHmac("sha256", serverSecret()).update(`order-owner:${key}`).digest("base64url");
}

/** Cookie settings: as long as contacts are kept in finished orders (retention.orderPiiDays), at most 1 year. */
export function ownerCookieOptions(days: number) {
  return { path: "/", maxAge: Math.max(1, Math.min(365, days)) * 86_400, httpOnly: true, sameSite: "lax" as const, secure: env.cookieSecure };
}

type CookieJar = Awaited<ReturnType<typeof cookies>>;

/** Hash of this browser's key, or null when the browser has none (or a malformed one). */
export function ownerHashFrom(jar: CookieJar): string | null {
  const v = jar.get(OWNER_COOKIE)?.value;
  return isOwnerKey(v) ? ownerKeyHash(v) : null;
}

/** Order numbers this browser holds a valid per-order cookie for (orders placed before the key, or in the last week). */
export function legacyOrderIds(jar: CookieJar): string[] {
  const out: string[] = [];
  for (const c of jar.getAll()) {
    if (!c.name.startsWith(ORDER_COOKIE_PREFIX)) continue;
    const publicId = c.name.slice(ORDER_COOKIE_PREFIX.length);
    if (PUBLIC_ID_RE.test(publicId) && canViewOrder(publicId, c.value)) out.push(publicId);
    if (out.length >= 30) break;
  }
  return out;
}

/** Prisma filter for the orders this browser may see; null when it may see none. Anonymised orders never match. */
export function browserOrdersWhere(jar: CookieJar): Prisma.OrderWhereInput | null {
  const hash = ownerHashFrom(jar);
  const legacy = legacyOrderIds(jar);
  const or: Prisma.OrderWhereInput[] = [];
  if (hash) or.push({ ownerKeyHash: hash });
  if (legacy.length) or.push({ publicId: { in: legacy } });
  if (!or.length) return null;
  return { anonymizedAt: null, OR: or };
}

/** True when this browser placed the order (owner key or the per-order cookie). */
export function isOrderOwner(jar: CookieJar, order: { publicId: string; ownerKeyHash: string | null; anonymizedAt: Date | null }): boolean {
  if (canViewOrder(order.publicId, jar.get(`${ORDER_COOKIE_PREFIX}${order.publicId}`)?.value)) return true;
  if (order.anonymizedAt || !order.ownerKeyHash) return false;
  const hash = ownerHashFrom(jar);
  return !!hash && hash === order.ownerKeyHash;
}
