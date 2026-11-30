"use client";
import { cn } from "../ui/cn";
import { setLowVision, useLowVision } from "@/lib/client/low-vision";

/**
 * Eye that opens and closes: the upper lid flips from an arch to a downward curve, the pupil shrinks away and the
 * lashes appear (styles: .sal-eye in globals.css; no motion under prefers-reduced-motion). The shapes differ
 * between the states, so the state is readable without colour.
 */
function AnimatedEye({ open }: { open: boolean }) {
  return (
    <svg className="sal-eye" data-open={open ? "" : undefined} width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path className="sal-eye-lower" d="M2.5 12C6 18.2 18 18.2 21.5 12" vectorEffect="non-scaling-stroke" />
      <path className="sal-eye-upper" d="M2.5 12C6 5.8 18 5.8 21.5 12" vectorEffect="non-scaling-stroke" />
      <circle className="sal-eye-pupil" cx="12" cy="12" r="3" />
      <g className="sal-eye-lashes">
        <path d="M5.5 13.8 4.3 16.2" />
        <path d="M12 14.8v2.6" />
        <path d="m18.5 13.8 1.2 2.4" />
      </g>
    </svg>
  );
}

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
      <AnimatedEye open={on} />
    </button>
  );
}
