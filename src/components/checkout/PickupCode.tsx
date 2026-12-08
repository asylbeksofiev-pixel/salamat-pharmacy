"use client";
// The customer's pickup code on their order page: Code 128 barcode for the pharmacy's scanner and the 6-digit code
// for manual entry. "Show barcode" opens it full screen on white (bars as wide as the screen allows) and asks the
// phone to keep the screen on while it is open.
import { useEffect, useRef, useState } from "react";
import { Barcode128 } from "../ui/Barcode128";
import { Button } from "../ui/Button";
import { Icon } from "../icons";
import { formatShortCode } from "@/lib/pickup-code";

export interface PickupCodeTexts {
  title: string;
  hint: string;
  show: string;
  close: string;
  manualLabel: string;
  brightness: string;
  barcodeLabel: string;
  orderNumber: string;
}

type WakeLockSentinelLike = { release: () => Promise<void> };

export function PickupCode({ barcode, shortCode, publicId, texts, note }: { barcode: string; shortCode: string; publicId: string; texts: PickupCodeTexts; note?: string }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
    if (!open) return;
    let lock: WakeLockSentinelLike | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<WakeLockSentinelLike> } };
    nav.wakeLock?.request("screen").then((l) => (lock = l)).catch(() => undefined);
    return () => void lock?.release().catch(() => undefined);
  }, [open]);

  const code = formatShortCode(shortCode);
  return (
    <section aria-labelledby="pickup-code-title" className="mt-6 rounded-[var(--radius-xl)] border-2 border-brand-600 bg-white p-5">
      <h2 id="pickup-code-title" className="flex items-center gap-2 text-lg font-bold">
        <Icon name="checkCircle" size={22} className="text-brand-600" />
        {texts.title}
      </h2>
      {note ? <p className="mt-1 text-sm text-ink-soft">{note}</p> : null}
      <div className="mt-4 rounded-[var(--radius-md)] bg-white py-3">
        <Barcode128 value={barcode} height={96} label={texts.barcodeLabel} maxModulePx={3} />
      </div>
      <p className="mt-2 text-center text-[0.95rem] font-semibold">{texts.hint}</p>
      <p className="mt-3 text-center text-sm text-muted">{texts.manualLabel}</p>
      <p className="text-center font-mono text-3xl font-bold tracking-[0.2em] text-ink" data-testid="pickup-short-code">{code}</p>
      <div className="mt-4 flex justify-center">
        <Button size="lg" icon="barcode" onClick={() => setOpen(true)}>{texts.show}</Button>
      </div>

      <dialog
        ref={dialog}
        onClose={() => setOpen(false)}
        aria-labelledby="pickup-code-full-title"
        className="m-0 h-dvh max-h-none w-screen max-w-none bg-white p-0 text-black backdrop:bg-white"
      >
        <div className="flex h-full flex-col items-center justify-center gap-5 px-3 py-6">
          <p id="pickup-code-full-title" className="text-center text-lg font-bold">{texts.hint}</p>
          <p className="text-sm text-neutral-700">{texts.orderNumber}: <span className="font-mono font-semibold">{publicId}</span></p>
          <div className="w-full bg-white py-4">
            <Barcode128 value={barcode} height={170} label={texts.barcodeLabel} maxModulePx={6} />
          </div>
          <p className="text-center text-sm text-neutral-700">{texts.manualLabel}</p>
          <p className="font-mono text-5xl font-bold tracking-[0.2em]">{code}</p>
          <p className="max-w-sm text-center text-sm text-neutral-700">{texts.brightness}</p>
          <Button size="lg" variant="secondary" onClick={() => setOpen(false)} autoFocus>{texts.close}</Button>
        </div>
      </dialog>
    </section>
  );
}
