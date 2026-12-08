import { NextResponse, after } from "next/server";
import { cookies } from "next/headers";
import { createOrder } from "@/server/orders/create";
import { notifyOperators } from "@/server/orders/notify";
import { processDueNotifications } from "@/server/notifications/queue";
import { currentClientHash, isSameOrigin, readJsonLimited } from "@/server/request";
import { env } from "@/server/env";
import { ORDER_COOKIE_PREFIX } from "@/server/orders/constants";
import { orderViewToken } from "@/server/orders/access";
import { logEvent } from "@/server/log";

/** A full request (30 lines, comment, address) is about 4 KB; anything far larger is not a form submission. */
const MAX_BODY_BYTES = 32 * 1024;

/** Creates a pickup request. Idempotent by idempotencyKey; prices are re-checked on the server. */
export async function POST(req: Request) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const body = await readJsonLimited(req, MAX_BODY_BYTES);
  if (!body.ok) return NextResponse.json({ error: "too_large" }, { status: 413 });
  try {
    const result = await createOrder(body.value, await currentClientHash());
    if (!result.ok) {
      const { ok: _ok, ...rest } = result;
      void _ok;
      return NextResponse.json(rest, { status: result.status });
    }
    if (!result.duplicate) {
      after(() => notifyOperators(result.orderId));
      // WhatsApp notices are already queued in the database; this only sends them now. If it fails or the function is
      // cut off, the retry cron and the "repeat" button in the admin panel pick them up.
      after(() => processDueNotifications({ orderId: result.orderId }).catch((e) => logEvent("error", "order_notification_worker_failed", { error: (e as Error).name })));
    }
    // Lets this browser (and only this one) see the request summary on the success page; no contact data is shown there.
    const jar = await cookies();
    jar.set(`${ORDER_COOKIE_PREFIX}${result.publicId}`, orderViewToken(result.publicId), { path: "/", maxAge: 60 * 60 * 24 * 7, httpOnly: true, sameSite: "lax", secure: env.cookieSecure });
    return NextResponse.json({ publicId: result.publicId, duplicate: result.duplicate }, { status: result.duplicate ? 200 : 201 });
  } catch (e) {
    // No personal data and no free-form error text in logs: the error class is enough to find the cause.
    logEvent("error", "order_create_failed", { error: (e as Error).name, code: (e as { code?: string }).code ?? null });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
