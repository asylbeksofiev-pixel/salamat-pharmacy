"use client";
import { Icon } from "../icons";
import { cn } from "../ui/cn";
import { setLowVision, useLowVision } from "@/lib/client/low-vision";

/**
 * Header button for the low-vision mode. The state is shown by the icon's shape (closed eye = off, open eye = on)
 * and a filled background, not by colour alone. The label names the action; `aria-pressed` carries the state.
 */
export function LowVisionToggle({ enableLabel, disableLabel, className }: { enableLabel: string; disableLabel: string; className?: string }) {
  const on = useLowVision();
  const label = on ? disableLabel : enableLabel;
  return (
    <button
      type="button"
      onClick={() => setLowVision(!on)}
      aria-pressed={on}
      aria-label={label}
      title={label}
      className={cn(
        "grid size-11 shrink-0 touch-manipulation place-items-center rounded-[var(--radius-md)] border-2 transition-[background-color,color,border-color] duration-200 select-none",
        on ? "border-brand-700 bg-brand-600 text-white hover:bg-brand-700" : "border-transparent text-ink-soft hover:bg-surface hover:text-ink",
        className,
      )}
    >
      <Icon name={on ? "eyeOpen" : "eyeClosed"} />
    </button>
  );
}
