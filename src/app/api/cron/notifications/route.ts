import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { processDueNotifications } from "@/server/notifications/queue";
import { logEvent } from "@/server/log";

/** Sends WhatsApp notices that are due (failed attempts waiting for a retry, or lost by a stopped function). Authorization: Bearer $CRON_SECRET. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const got = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (!secret || got.length !== expected.length || !timingSafeEqual(Buffer.from(got), Buffer.from(expected))) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const res = await processDueNotifications({ limit: 100 });
  logEvent("info", "notifications_cron", res);
  return NextResponse.json(res);
}
