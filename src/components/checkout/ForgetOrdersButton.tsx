"use client";
// For a shared or someone else's device: removes the order history from this browser (two steps, so it is not
// pressed by accident). Also clears the list of recent order numbers kept for the cart page.
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useSite } from "../site/SiteProvider";
import { Button } from "../ui/Button";
import { useToast } from "../ui/Toast";
import { Icon } from "../icons";
import { forgetRecentOrders } from "./RecentOrders";

export function ForgetOrdersButton() {
  const { t } = useSite();
  const router = useRouter();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const m = t.myOrders;
  return (
    <div className="rounded-[var(--radius-lg)] border border-line bg-white p-4" data-testid="forget-orders">
      <p className="flex items-center gap-2 font-semibold text-ink">
        <Icon name="device" size={20} className="shrink-0 text-muted" />
        {m.forgetTitle}
      </p>
      <p className="mt-1 text-sm text-muted">{m.forgetText}</p>
      {confirm ? (
        <div className="sal-reveal mt-3 flex flex-wrap gap-2">
          <Button
            variant="danger"
            size="sm"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const res = await fetch("/api/orders/mine", { method: "DELETE" });
                if (!res.ok) throw new Error(String(res.status));
                forgetRecentOrders();
                toast(m.forgotten, "success");
                setConfirm(false);
                router.refresh();
              } catch {
                toast(m.forgetFailed, "error");
              } finally {
                setBusy(false);
              }
            }}
          >
            {m.forgetConfirm}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setConfirm(false)} disabled={busy}>
            {m.cancel}
          </Button>
        </div>
      ) : (
        <Button variant="outline" size="sm" className="mt-3" icon="trash" onClick={() => setConfirm(true)}>
          {m.forget}
        </Button>
      )}
    </div>
  );
}
