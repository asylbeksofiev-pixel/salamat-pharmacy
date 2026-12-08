// Order pickup by the customer's code (docs/pickup-barcode.md).
//
// Every order gets one OrderPickupCode row: a random seed from which the server key derives the barcode (20 digits)
// and the 6-digit code. Codes are never stored: lookups go through HMACs, so a copy of the database (backup, leak)
// does not let anyone collect orders. Scanning only *finds* an order; handing it over is a separate request that
// re-checks the code and changes the status in one conditional UPDATE, so two cashiers cannot issue it twice.
import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { serverSecret } from "../secret";
import { audit } from "../audit";
import { rateLimit, rateLimitCount, secondsToWindowEnd } from "../rate-limit";
import { can, canAccessPharmacy } from "../auth/permissions";
import type { StaffUser } from "../auth/session";
import {
  PICKUP_BARCODE_PREFIX,
  parsePickupInput,
  type PickupErrorCode,
  type PickupIssueResponse,
  type PickupLookupResponse,
  type PickupOrderView,
} from "@/lib/pickup-code";

/** A code works this many days after the order was placed (the customer's order page is kept for 7 days too). */
export const PICKUP_CODE_TTL_DAYS = 7;
/** When an order becomes "ready", its code works at least this many days from that moment. */
export const READY_HOLD_DAYS = 3;

const ACTIVE_STATUSES = ["NEW", "PROCESSING", "CONFIRMED", "READY"] as const;

// Attempt limits. A barcode cannot be guessed (≈60 bits), a 6-digit code can, so wrong 6-digit codes are limited
// per staff member and per pharmacy; every lookup is also limited per staff member.
const WINDOW = 15 * 60;
export const PICKUP_LIMITS = { requestsPerUser: 150, shortMissesPerUser: 10, shortMissesPerPharmacy: 30, barcodeMissesPerUser: 40 } as const;

let cachedKey: Buffer | null = null;
function codeKey(): Buffer {
  cachedKey ??= createHmac("sha256", serverSecret()).update("salamat-pickup-code:v1").digest();
  return cachedKey;
}

function mac(label: string, value: string): Buffer {
  return createHmac("sha256", codeKey()).update(`${label}:${value}`).digest();
}

/** n decimal digits from 128 bits of an HMAC: the modulo bias is far below anything measurable. */
function digits(buf: Buffer, n: number): string {
  return (BigInt(`0x${buf.subarray(0, 16).toString("hex")}`) % BigInt(10) ** BigInt(n)).toString().padStart(n, "0");
}

export function derivePickupCodes(seed: string): { barcode: string; shortCode: string } {
  return { barcode: PICKUP_BARCODE_PREFIX + digits(mac("barcode", seed), 18), shortCode: digits(mac("short", seed), 6) };
}

export function barcodeLookupHash(barcode: string): string {
  return mac("lookup-barcode", barcode).toString("hex");
}

export function shortCodeLookupHash(code: string): string {
  return mac("lookup-short", code).toString("hex");
}

const DAY = 86_400_000;

/**
 * Creates the pickup code of a new order inside the caller's transaction. A 6-digit code that is in use by another
 * working code is skipped; if two orders still race for the same one, the unique index fails the transaction and
 * createOrder() retries it as a whole.
 */
export async function createPickupCode(tx: Prisma.TransactionClient, order: { id: string; createdAt: Date; ready?: boolean }) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const seed = randomBytes(16).toString("base64url");
    const { barcode, shortCode } = derivePickupCodes(seed);
    const barcodeHash = barcodeLookupHash(barcode);
    const shortHash = shortCodeLookupHash(shortCode);
    const clash = await tx.orderPickupCode.findFirst({ where: { OR: [{ activeShortHash: shortHash }, { barcodeHash }] }, select: { orderId: true } });
    if (clash) continue;
    let expiresAt = new Date(order.createdAt.getTime() + PICKUP_CODE_TTL_DAYS * DAY);
    if (order.ready) expiresAt = new Date(Math.max(expiresAt.getTime(), Date.now() + READY_HOLD_DAYS * DAY));
    return tx.orderPickupCode.create({ data: { orderId: order.id, seed, barcodeHash, shortCodeHash: shortHash, activeShortHash: shortHash, expiresAt } });
  }
  throw new Error("Could not allocate a pickup code");
}

/**
 * The pickup code of an existing order, created on first use for orders placed before codes existed.
 * Returns null for finished, cancelled or anonymised orders (they never get a code).
 */
export async function ensurePickupCode(orderId: string) {
  const existing = await prisma.orderPickupCode.findUnique({ where: { orderId } });
  if (existing) return existing;
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, createdAt: true, status: true, anonymizedAt: true } });
  if (!order || order.anonymizedAt || !(ACTIVE_STATUSES as readonly string[]).includes(order.status)) return null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction((tx) => createPickupCode(tx, { id: order.id, createdAt: order.createdAt, ready: order.status === "READY" }));
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
      // Created by a parallel request (the same page opened twice), or a 6-digit clash: read again / try again.
      const again = await prisma.orderPickupCode.findUnique({ where: { orderId } });
      if (again) return again;
    }
  }
  throw new Error("Could not allocate a pickup code");
}

export type PickupCodeState = "active" | "expired" | "revoked" | "none";

export function pickupCodeState(code: { expiresAt: Date; revokedAt: Date | null } | null, now = new Date()): PickupCodeState {
  if (!code) return "none";
  if (code.revokedAt) return "revoked";
  return code.expiresAt <= now ? "expired" : "active";
}

/** Both codes stop working (issued, cancelled, anonymised). The barcode hash stays, so a later scan says why. */
export async function revokePickupCode(tx: Prisma.TransactionClient, orderIds: string[], reason: "issued" | "cancelled" | "anonymized" | "expired") {
  if (!orderIds.length) return;
  await tx.orderPickupCode.updateMany({ where: { orderId: { in: orderIds }, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: reason, activeShortHash: null } });
}

/** The order became ready: its code keeps working at least READY_HOLD_DAYS from now (also brings an expired one back). */
export async function extendPickupCodeForReady(tx: Prisma.TransactionClient, orderId: string) {
  await tx.$executeRaw`
    UPDATE "OrderPickupCode"
    SET "expiresAt" = GREATEST("expiresAt", (now() AT TIME ZONE 'UTC') + make_interval(days => ${READY_HOLD_DAYS}::int)),
        "updatedAt" = (now() AT TIME ZONE 'UTC')
    WHERE "orderId" = ${orderId} AND "revokedAt" IS NULL`;
}

/** Daily cron: expired 6-digit codes are released so the digits can be used again (barcodes stay unique for good). */
export async function releaseExpiredPickupCodes(): Promise<number> {
  const res = await prisma.orderPickupCode.updateMany({
    where: { revokedAt: null, expiresAt: { lt: new Date() } },
    data: { revokedAt: new Date(), revokedReason: "expired", activeShortHash: null },
  });
  return res.count;
}

// ---------------------------------------------------------------------------------------------------------------
// Pickup desk

type Fail = Extract<PickupLookupResponse, { ok: false }>;
const fail = (error: PickupErrorCode, extra: Omit<Fail, "ok" | "error"> = {}): Fail => ({ ok: false, error, ...extra });

async function buildView(user: StaffUser, orderId: string, via: PickupOrderView["via"]): Promise<PickupOrderView | null> {
  const o = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      pharmacy: { select: { id: true, addressRu: true } },
      items: { orderBy: { id: "asc" }, include: { variant: { select: { salamatSku: true } } } },
      events: { where: { toStatus: { in: ["CONFIRMED", "READY"] } }, orderBy: { createdAt: "asc" }, select: { toStatus: true, createdAt: true } },
      issuedBy: { select: { name: true } },
      pickupCode: { select: { expiresAt: true, revokedAt: true } },
    },
  });
  if (!o) return null;
  const contacts = can(user, "orders.contacts") && canAccessPharmacy(user, "orders.contacts", o.pharmacyId);
  const state = o.status === "COMPLETED" ? "issued" : o.status === "READY" ? "ready" : "not_ready";
  const at = (s: "CONFIRMED" | "READY") => o.events.findLast((e) => e.toStatus === s)?.createdAt.toISOString() ?? null;
  return {
    id: o.id,
    publicId: o.publicId,
    status: o.status,
    state,
    pharmacy: { id: o.pharmacy.id, address: o.pharmacy.addressRu },
    createdAt: o.createdAt.toISOString(),
    confirmedAt: at("CONFIRMED"),
    readyAt: at("READY"),
    items: o.items.map((i) => ({
      id: i.id,
      name: i.nameSnapshot,
      // Catalogue products keep the SALAMAT article in skuSnapshot ("#id" when there is none); SKUs have salamatSku.
      article: i.variant?.salamatSku ?? (!i.variantId && i.skuSnapshot && !i.skuSnapshot.startsWith("#") ? i.skuSnapshot : null),
      quantity: i.quantity,
      unitPriceKzt: i.unitPriceKzt,
      lineTotalKzt: i.lineTotalKzt,
      prescription: i.prescriptionSnapshot,
    })),
    totalKzt: o.totalKzt,
    hasUnpricedItems: o.hasUnpricedItems,
    customer: contacts && !o.anonymizedAt ? { name: o.customerName, phone: o.customerPhone } : null,
    customerHidden: !contacts ? "no_permission" : o.anonymizedAt ? "anonymized" : null,
    forOther: o.forOther,
    recipient: contacts && !o.anonymizedAt && o.forOther && o.recipientName && o.recipientPhone ? { name: o.recipientName, phone: o.recipientPhone } : null,
    issuedAt: o.issuedAt?.toISOString() ?? null,
    issuedBy: o.issuedAt ? (o.issuedBy?.name ?? "сотрудник удалён") : null,
    codeExpiresAt: o.pickupCode?.expiresAt.toISOString() ?? null,
    via,
  };
}

const missKeys = {
  shortUser: (id: string) => `pickup:miss6:u:${id}`,
  shortPharmacy: (id: string) => `pickup:miss6:p:${id}`,
  barcodeUser: (id: string) => `pickup:miss20:u:${id}`,
};

async function recordMiss(kind: "barcode" | "short", user: StaffUser, stationId: string) {
  if (kind === "short") {
    await Promise.all([rateLimit(missKeys.shortUser(user.id), Number.MAX_SAFE_INTEGER, WINDOW), rateLimit(missKeys.shortPharmacy(stationId), Number.MAX_SAFE_INTEGER, WINDOW)]);
  } else {
    await rateLimit(missKeys.barcodeUser(user.id), Number.MAX_SAFE_INTEGER, WINDOW);
  }
}

async function locked(kind: "barcode" | "short", user: StaffUser, stationId: string): Promise<boolean> {
  if (kind === "barcode") return (await rateLimitCount(missKeys.barcodeUser(user.id), WINDOW)) >= PICKUP_LIMITS.barcodeMissesPerUser;
  const [u, p] = await Promise.all([rateLimitCount(missKeys.shortUser(user.id), WINDOW), rateLimitCount(missKeys.shortPharmacy(stationId), WINDOW)]);
  return u >= PICKUP_LIMITS.shortMissesPerUser || p >= PICKUP_LIMITS.shortMissesPerPharmacy;
}

/**
 * Finds the order behind a scanned or typed code for a cashier working in `stationId`. Read-only apart from the
 * attempt counters. The order is shown only when it belongs to that pharmacy; other answers carry no order data
 * (the order number only for this pharmacy's own cancelled or expired orders).
 */
export async function lookupPickup(user: StaffUser, input: { code: string; stationId: string }): Promise<PickupLookupResponse> {
  const parsed = parsePickupInput(input.code);
  if (parsed.kind === "empty" || parsed.kind === "invalid") return fail("invalid");
  if (parsed.kind === "product_barcode" || parsed.kind === "order_number") return fail(parsed.kind);
  if (!input.stationId) return fail("no_station");
  if (!canAccessPharmacy(user, "orders.issue", input.stationId)) return fail("forbidden");
  const station = await prisma.pharmacy.findUnique({ where: { id: input.stationId }, select: { id: true } });
  if (!station) return fail("no_station");

  if (!(await rateLimit(`pickup:req:u:${user.id}`, PICKUP_LIMITS.requestsPerUser, WINDOW))) return fail("rate_limited", { retryAfterSec: secondsToWindowEnd(WINDOW) });
  if (await locked(parsed.kind, user, input.stationId)) return fail("rate_limited", { retryAfterSec: secondsToWindowEnd(WINDOW) });

  const select = { orderId: true, expiresAt: true, revokedAt: true, revokedReason: true, order: { select: { id: true, publicId: true, status: true, pharmacyId: true } } } as const;
  let row;
  if (parsed.kind === "barcode") {
    row = await prisma.orderPickupCode.findUnique({ where: { barcodeHash: barcodeLookupHash(parsed.value) }, select });
  } else {
    const hash = shortCodeLookupHash(parsed.value);
    row =
      (await prisma.orderPickupCode.findUnique({ where: { activeShortHash: hash }, select })) ??
      // Not working any more: the most recent order with these digits says why (issued, cancelled, expired).
      (await prisma.orderPickupCode.findFirst({ where: { shortCodeHash: hash, updatedAt: { gt: new Date(Date.now() - 14 * DAY) } }, orderBy: { updatedAt: "desc" }, select }));
  }
  if (!row) {
    await recordMiss(parsed.kind, user, input.stationId);
    return fail("not_found");
  }
  const via = parsed.kind === "barcode" ? "barcode" : "manual_code";
  if (row.order.pharmacyId !== input.stationId) {
    // A valid code of another pharmacy: say so, show nothing. Counted like a miss, so 6-digit codes cannot be probed.
    if (parsed.kind === "short") await recordMiss("short", user, input.stationId);
    return fail("wrong_branch");
  }
  if (row.order.status === "CANCELLED") return fail("cancelled", { publicId: row.order.publicId });
  if (row.order.status === "COMPLETED") {
    const order = await buildView(user, row.order.id, via);
    return order ? { ok: true, order } : fail("not_found");
  }
  if (row.revokedAt) return row.revokedReason === "expired" ? fail("expired", { publicId: row.order.publicId }) : fail("not_found");
  if (row.expiresAt <= new Date()) return fail("expired", { publicId: row.order.publicId });
  const order = await buildView(user, row.order.id, via);
  return order ? { ok: true, order } : fail("not_found");
}

class IssueConflict extends Error {}

/**
 * Hands the order over: the code is checked again, then in one transaction the order goes READY → COMPLETED with the
 * database time and the staff member (conditional UPDATE: of two simultaneous confirmations exactly one wins), both
 * codes stop working, and the status history and audit log get an entry.
 */
export async function issuePickup(user: StaffUser, input: { code: string; stationId: string; orderId: string }): Promise<PickupIssueResponse> {
  const found = await lookupPickup(user, input);
  if (!found.ok) return found;
  if (found.order.id !== input.orderId) return fail("changed");
  if (found.order.state === "issued") return fail("already_issued", { order: found.order });
  if (found.order.state !== "ready") return fail("not_ready", { order: found.order });
  const via = found.order.via;
  try {
    const issuedAt = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ issuedAt: Date }[]>`
        UPDATE "Order"
        SET "status" = 'COMPLETED', "issuedAt" = (now() AT TIME ZONE 'UTC'), "issuedById" = ${user.id}, "updatedAt" = (now() AT TIME ZONE 'UTC')
        WHERE "id" = ${input.orderId} AND "status" = 'READY' AND "pharmacyId" = ${input.stationId}
        RETURNING "issuedAt"`;
      if (rows.length !== 1) throw new IssueConflict();
      const codes = await tx.$executeRaw`
        UPDATE "OrderPickupCode"
        SET "revokedAt" = (now() AT TIME ZONE 'UTC'), "revokedReason" = 'issued', "activeShortHash" = NULL, "updatedAt" = (now() AT TIME ZONE 'UTC')
        WHERE "orderId" = ${input.orderId} AND "revokedAt" IS NULL AND "expiresAt" > (now() AT TIME ZONE 'UTC')`;
      if (codes !== 1) throw new IssueConflict();
      const at = rows[0].issuedAt;
      await tx.orderEvent.create({ data: { orderId: input.orderId, fromStatus: "READY", toStatus: "COMPLETED", adminUserId: user.id, via, createdAt: at } });
      await audit(user.id, "order.issue", "Order", input.orderId, `${found.order.publicId}: выдан покупателю ${via === "barcode" ? "по штрихкоду" : "по коду из 6 цифр"}`, { via, pharmacyId: input.stationId }, tx);
      return at;
    });
    const order = await buildView(user, input.orderId, via);
    return { ok: true, order: order!, issuedAt: issuedAt.toISOString(), issuedBy: user.name };
  } catch (e) {
    if (!(e instanceof IssueConflict)) throw e;
    // Someone else issued (or changed) it a moment earlier: show what happened, without retrying.
    const order = await buildView(user, input.orderId, via);
    if (order?.state === "issued") return fail("already_issued", { order });
    if (order?.status === "CANCELLED") return fail("cancelled", { publicId: order.publicId });
    return fail("changed");
  }
}
