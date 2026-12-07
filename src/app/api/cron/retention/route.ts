import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runRetention } from "@/server/retention";
import { retryPendingNotifications } from "@/server/orders/notify";
import { logEvent } from "@/server/log";

/** Daily retention job and re-sending of lost e-mail notices for Vercel Cron (vercel.json). Requires Authorization: Bearer $CRON_SECRET. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const got = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (!secret || got.length !== expected.length || !timingSafeEqual(Buffer.from(got), Buffer.from(expected))) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const result = await runRetention();
  // Safety net for e-mail notices lost when the request's own function stopped before sending (no personal data).
  const notices = await retryPendingNotifications(50);
  logEvent("info", "retention_run", { ...result, noticesTried: notices.tried, noticesSent: notices.sent });
  return NextResponse.json({ ...result, notices });
}
