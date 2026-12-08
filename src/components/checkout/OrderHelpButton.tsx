"use client";
// "Help with the order": a clear button in the cart, at checkout and on order pages. It opens a small dialog with the
// order help line from the settings. While SALAMAT has not provided that number, the dialog says "the number will be
// available soon" and has no call button — nothing to dial that does not exist. The selected pharmacy's own phone
// (real branch data) is offered meanwhile when there is one.
import { useState } from "react";
import { fmt } from "@/lib/i18n/config";
import { formatPhone, telHref } from "@/lib/format";
import { useSite } from "../site/SiteProvider";
import { Modal } from "../ui/Dialog";
import { Icon } from "../icons";
import { cn } from "../ui/cn";

export function OrderHelpButton({ publicId, className, variant = "card" }: { publicId?: string; className?: string; variant?: "card" | "compact" }) {
  const { t, orderHelp, pharmacy } = useSite();
  const [open, setOpen] = useState(false);
  const h = t.orderHelp;
  const pharmacyPhone = pharmacy?.phones[0] ?? null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        data-testid="order-help-button"
        className={cn(
          "press group flex w-full items-center gap-3 rounded-[var(--radius-lg)] text-left transition-[background-color,border-color,box-shadow] duration-200 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-brand-600",
          variant === "card"
            ? "min-h-16 border border-brand-200 bg-brand-50/70 px-4 py-3 hover:border-brand-300 hover:bg-brand-50 hover:shadow-[var(--shadow-card)]"
            : "min-h-12 border border-line-strong bg-white px-3.5 py-2 hover:border-brand-600",
          className,
        )}
      >
        <span className="sal-help-icon grid size-10 shrink-0 place-items-center rounded-full bg-white text-brand-700 shadow-[0_1px_2px_rgb(20_35_26/0.08)]">
          <Icon name="phone" size={20} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block leading-snug font-semibold text-ink">{h.button}</span>
          {variant === "card" ? <span className="mt-0.5 block text-sm leading-snug text-muted">{orderHelp.phone ? formatPhone(orderHelp.phone) : h.phoneSoon}</span> : null}
        </span>
        <Icon name="chevronRight" size={18} className="shrink-0 text-muted transition-transform duration-200 motion-safe:group-hover:translate-x-0.5" />
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title={h.title} closeLabel={t.common.close}>
        <div className="flex flex-col gap-4" data-testid="order-help-dialog">
          <p className="text-[0.95rem] leading-relaxed text-ink-soft">{h.text}</p>
          {orderHelp.phone ? (
            <div className="sal-rise flex flex-col gap-2">
              <a
                href={telHref(orderHelp.phone)}
                className="press flex min-h-14 items-center gap-3 rounded-[var(--radius-md)] bg-brand-600 px-4 py-2 text-white transition-colors hover:bg-brand-700 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
              >
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white/15">
                  <Icon name="phone" size={20} />
                </span>
                <span>
                  <span className="block leading-snug font-semibold">{h.call}</span>
                  <span className="block text-sm text-white/85 tabular-nums">{formatPhone(orderHelp.phone)}</span>
                </span>
              </a>
              {orderHelp.hours ? <p className="text-sm text-muted">{fmt(h.hours, { hours: orderHelp.hours })}</p> : null}
            </div>
          ) : (
            <div className="sal-rise rounded-[var(--radius-lg)] border border-dashed border-line-strong bg-surface p-4" role="status">
              <p className="flex items-center gap-2 font-semibold text-ink" data-testid="order-help-soon">
                <Icon name="clock" size={20} className="shrink-0 text-brand-600" />
                {h.phoneSoon}
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{h.phoneSoonText}</p>
            </div>
          )}
          {!orderHelp.phone && pharmacyPhone ? (
            <a
              href={telHref(pharmacyPhone)}
              className="press flex min-h-12 items-center gap-3 rounded-[var(--radius-md)] border border-line-strong px-3.5 py-2 transition-colors hover:border-brand-600"
            >
              <Icon name="store" size={20} className="shrink-0 text-brand-600" />
              <span className="min-w-0">
                <span className="block text-sm text-muted">{h.pharmacyPhone}</span>
                <span className="block font-semibold tabular-nums">{formatPhone(pharmacyPhone)}</span>
              </span>
            </a>
          ) : null}
          {publicId ? <p className="text-sm text-muted">{fmt(h.orderNumberHint, { publicId })}</p> : null}
        </div>
      </Modal>
    </>
  );
}
