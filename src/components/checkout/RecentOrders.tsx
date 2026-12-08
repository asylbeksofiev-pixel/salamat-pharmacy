"use client";
// The last orders placed in this browser, so the customer can reopen the order page (and its pickup code) at the
// pharmacy without keeping the tab open. Only order numbers are kept; the page itself still requires the signed
// cookie set when the order was placed, so the list is useless on another device.
import Link from "next/link";
import { useEffect, useSyncExternalStore } from "react";
import { createStore } from "@/lib/client/stores";

interface RecentOrder {
  publicId: string;
  at: number;
}

const KEEP_MS = 7 * 86_400_000;
const recent = createStore<RecentOrder[]>(
  "salamat_recent_orders_v1",
  (v) =>
    Array.isArray(v)
      ? v
          .filter((o) => o && typeof o.publicId === "string" && /^S-[2-9A-Z]{4}-[2-9A-Z]{4}$/.test(o.publicId) && typeof o.at === "number")
          .filter((o) => Date.now() - o.at < KEEP_MS) // order pages are viewable for a week; older numbers are dropped
          .slice(0, 5)
      : [],
  [],
);

export function RememberOrder({ publicId }: { publicId: string }) {
  useEffect(() => {
    const now = Date.now();
    const list = recent.read().filter((o) => o.publicId !== publicId && now - o.at < KEEP_MS);
    recent.write([{ publicId, at: now }, ...list].slice(0, 5));
  }, [publicId]);
  return null;
}

const empty: RecentOrder[] = [];

export function RecentOrders({ title, href }: { title: string; href: (publicId: string) => string }) {
  const list = useSyncExternalStore(recent.subscribe, recent.read, () => empty);
  if (!list.length) return null;
  return (
    <section aria-label={title} className="mt-8 rounded-[var(--radius-lg)] border border-line bg-white p-4">
      <h2 className="font-semibold">{title}</h2>
      <ul className="mt-2 flex flex-wrap gap-2">
        {list.map((o) => (
          <li key={o.publicId}>
            <Link href={href(o.publicId)} className="inline-flex h-10 items-center rounded-[var(--radius-md)] border border-line-strong px-3 font-mono font-semibold hover:border-brand-600">
              {o.publicId}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
