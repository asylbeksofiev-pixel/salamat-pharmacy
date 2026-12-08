"use client";
// "Repeat order": puts the products of a previous order back into the cart (merged with what is already there) and
// opens the cart, where the customer changes quantities and the pharmacy. The cart re-checks price and stock on the
// server; prices are never copied from the old order (seenPriceKzt: null = "to be confirmed").
// The lines come from the server page that has already checked that this browser owns the order.
import { useRouter } from "next/navigation";
import { useState } from "react";
import { cartStore } from "@/lib/client/stores";
import { fmt } from "@/lib/i18n/config";
import { useSite } from "../site/SiteProvider";
import { Button } from "../ui/Button";
import { useToast } from "../ui/Toast";
import type { RepeatPlan } from "@/server/orders/history";

export function RepeatOrderButton({ plan, maxQty, size = "md", variant = "primary", className }: { plan: RepeatPlan; maxQty: number; size?: "sm" | "md" | "lg"; variant?: "primary" | "outline" | "secondary"; className?: string }) {
  const { t, href } = useSite();
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const m = t.myOrders;
  if (!plan.lines.length) return <p className="text-sm text-muted">{m.repeatNothing}</p>;
  return (
    <Button
      size={size}
      variant={variant}
      icon="repeat"
      className={className}
      loading={busy}
      data-testid="repeat-order"
      onClick={() => {
        setBusy(true);
        for (const l of plan.lines) cartStore.add({ variantId: l.variantId, name: l.name, seenPriceKzt: null }, l.quantity, maxQty);
        const missing = plan.missing.length ? ` ${fmt(m.repeatMissing, { names: plan.missing.slice(0, 3).join(", ") })}` : "";
        toast(`${m.repeated}.${missing}`, "success");
        router.push(href("/cart"));
      }}
    >
      {m.repeat}
    </Button>
  );
}
