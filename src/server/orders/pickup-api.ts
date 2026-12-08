// Shared body of the pickup desk API routes (/api/admin/pickup/lookup and /issue): same-origin check, staff session
// with "orders.issue", a small JSON body, no caching. Codes arrive only in POST bodies, so they never appear in URLs,
// browser history or access logs, and they are never written to the application log.
import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";
import { AccessDeniedError, requireStaff, type StaffUser } from "../auth/session";
import { isSameOrigin, readJsonLimited } from "../request";
import { isDatabaseUnavailable } from "../db-errors";
import { logEvent } from "../log";
import type { PickupErrorCode } from "@/lib/pickup-code";

const bodySchema = z.object({
  code: z.string().max(64),
  pharmacyId: z.string().max(40).default(""),
  orderId: z.string().max(40).optional(),
});
export type PickupBody = z.infer<typeof bodySchema>;

const HTTP_STATUS: Record<PickupErrorCode, number> = {
  invalid: 422,
  product_barcode: 422,
  order_number: 422,
  not_found: 404,
  expired: 410,
  cancelled: 409,
  wrong_branch: 403,
  not_ready: 409,
  already_issued: 409,
  changed: 409,
  rate_limited: 429,
  no_station: 400,
  forbidden: 403,
  unauthorized: 401,
  unavailable: 503,
};

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function handlePickupRequest(
  req: Request,
  event: "pickup_lookup" | "pickup_issue",
  run: (user: StaffUser, body: PickupBody) => Promise<{ ok: boolean; error?: PickupErrorCode }>,
) {
  if (!isSameOrigin(req)) return json({ ok: false, error: "forbidden" }, 403);
  try {
    let user: StaffUser;
    try {
      user = await requireStaff("orders.issue");
    } catch (e) {
      if (e instanceof AccessDeniedError) return json({ ok: false, error: e.message === "Требуется вход" ? "unauthorized" : "forbidden" }, e.message === "Требуется вход" ? 401 : 403);
      throw e;
    }
    const raw = await readJsonLimited(req, 2048);
    const parsed = bodySchema.safeParse(raw.ok ? raw.value : null);
    if (!parsed.success) return json({ ok: false, error: "invalid" }, 422);
    const result = await run(user, parsed.data);
    // Outcome only: no code, no order number, no customer data.
    if (!result.ok) logEvent("info", event, { outcome: result.error ?? "error" });
    return json(result, result.ok ? 200 : HTTP_STATUS[result.error ?? "unavailable"]);
  } catch (e) {
    const unavailable = isDatabaseUnavailable(e);
    logEvent("error", `${event}_failed`, { error: (e as Error).name, code: (e as { code?: string }).code ?? null, unavailable });
    return json({ ok: false, error: "unavailable" }, unavailable ? 503 : 500);
  }
}
