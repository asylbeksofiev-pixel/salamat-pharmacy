import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@/server/db";
import { isSameOrigin } from "@/server/request";
import { ORDER_COOKIE_PREFIX } from "@/server/orders/constants";
import { OWNER_COOKIE, ownerHashFrom } from "@/server/orders/owner";
import { logEvent } from "@/server/log";

/**
 * "Forget my orders on this device": unlinks the orders from this browser's key and deletes the key and the per-order
 * cookies. The orders stay with the pharmacy; nothing else changes. Idempotent.
 */
export async function DELETE(req: Request) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const jar = await cookies();
  const hash = ownerHashFrom(jar);
  try {
    if (hash) await prisma.order.updateMany({ where: { ownerKeyHash: hash }, data: { ownerKeyHash: null } });
  } catch (e) {
    logEvent("error", "order_history_forget_failed", { error: (e as Error).name });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
  jar.delete(OWNER_COOKIE);
  for (const c of jar.getAll()) if (c.name.startsWith(ORDER_COOKIE_PREFIX)) jar.delete(c.name);
  return NextResponse.json({ ok: true });
}
