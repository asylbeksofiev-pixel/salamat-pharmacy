import { NextResponse } from "next/server";
import { activeProvider } from "@/server/notifications/registry";
import { applyDeliveryReceipt } from "@/server/notifications/queue";
import { logEvent } from "@/server/log";

/**
 * Delivery statuses from the WhatsApp vendor. Enabled only when the active provider implements parseWebhook(), which
 * must verify the vendor's signature itself; a request that fails verification changes nothing.
 */
export async function POST(req: Request) {
  const provider = activeProvider();
  if (!provider?.parseWebhook) return NextResponse.json({ error: "not_found" }, { status: 404 });
  let receipts;
  try {
    receipts = await provider.parseWebhook(req);
  } catch {
    receipts = null;
  }
  if (!receipts) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  let changed = 0;
  for (const r of receipts.slice(0, 200)) changed += await applyDeliveryReceipt(r);
  logEvent("info", "whatsapp_receipts", { received: receipts.length, changed });
  return NextResponse.json({ ok: true });
}
