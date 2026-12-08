"use client";
// Modal and Drawer built on the native <dialog>: focus is trapped, Escape closes, focus returns to the trigger.
// Opening and closing are animated (CSS in globals.css); content stays mounted until the close animation ends.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "./cn";
import { Icon } from "../icons";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  closeLabel: string;
  className?: string;
  description?: ReactNode;
  /** Wider dialog that fills the screen height on phones (header and footer stay fixed, the body scrolls). */
  tall?: boolean;
  /** A small control next to the title (outside the heading, so it is not part of the dialog's name). */
  titleAside?: ReactNode;
}

const CLOSE_FALLBACK_MS = 260;

// Page scroll stays locked while any dialog is open (a dialog opened on top of another must not unlock it on close).
let openDialogs = 0;
function lockScroll() {
  openDialogs += 1;
  document.documentElement.style.overflow = "hidden";
}
function unlockScroll() {
  openDialogs = Math.max(0, openDialogs - 1);
  if (openDialogs === 0) document.documentElement.style.overflow = "";
}

function useDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const locked = useRef(false);
  // Unlock the page as soon as the dialog closes (not a task later, when the "close" event arrives).
  const release = useCallback(() => {
    if (!locked.current) return;
    locked.current = false;
    unlockScroll();
  }, []);
  const onCloseRef = useRef(onClose);
  // Keep content rendered while the closing animation plays.
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open) {
      delete d.dataset.closing;
      if (!d.open) {
        opener.current = document.activeElement;
        d.showModal();
        // A dialog may name what gets focus first (the title of a long dialog, so it is read out and no button
        // is pre-selected); otherwise the browser focuses the first control.
        d.querySelector<HTMLElement>("[data-autofocus]")?.focus();
        if (!locked.current) {
          locked.current = true;
          lockScroll();
        }
      }
      return;
    }
    if (!d.open) return;
    // Play the exit animation, then really close the dialog.
    d.dataset.closing = "true";
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      d.removeEventListener("animationend", onEnd);
      delete d.dataset.closing;
      d.close();
      release();
      setMounted(false);
    };
    const onEnd = (e: AnimationEvent) => {
      if (e.target === d) finish();
    };
    d.addEventListener("animationend", onEnd);
    const timer = window.setTimeout(finish, CLOSE_FALLBACK_MS);
    return () => {
      window.clearTimeout(timer);
      d.removeEventListener("animationend", onEnd);
    };
  }, [open, release]);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const handleClose = () => {
      release();
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
    // Escape: let the parent close us so the exit animation runs.
    const handleCancel = (e: Event) => {
      e.preventDefault();
      onCloseRef.current();
    };
    d.addEventListener("close", handleClose);
    d.addEventListener("cancel", handleCancel);
    return () => {
      d.removeEventListener("close", handleClose);
      d.removeEventListener("cancel", handleCancel);
      release();
    };
  }, [release]);

  return { ref, mounted };
}

export function Modal({ open, onClose, title, children, footer, closeLabel, className, description, tall = false, titleAside }: DialogProps) {
  const { ref, mounted } = useDialog(open, onClose);
  const titleId = useId();
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={cn(
        "sal-modal m-auto rounded-[var(--radius-xl)] bg-white p-0 text-ink shadow-[var(--shadow-pop)] backdrop:bg-ink/45 backdrop:backdrop-blur-[2px]",
        tall ? "w-[min(44rem,calc(100vw-1rem))] max-w-none" : "w-[min(32rem,calc(100vw-2rem))]",
        className,
      )}
    >
      {mounted ? (
        <div className={cn("flex flex-col", tall ? "h-[min(46rem,calc(100dvh-1rem))] max-h-[calc(100dvh-1rem)]" : "max-h-[85vh]")}>
          <div className="border-b border-line px-5 py-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-1">
                <h2 id={titleId} className="text-lg font-semibold outline-none" tabIndex={tall ? -1 : undefined} data-autofocus={tall ? "" : undefined}>
                  {title}
                </h2>
                {titleAside}
              </div>
              <button type="button" onClick={onClose} className="-my-1 -mr-2 grid size-10 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface hover:text-ink" aria-label={closeLabel}>
                <Icon name="close" />
              </button>
            </div>
            {/* Full width under the title row, so a short line is not wrapped by the close button. */}
            {description ? <div className="mt-0.5 text-[0.8125rem] text-muted sm:text-sm">{description}</div> : null}
          </div>
          <div className={cn("overflow-x-hidden overflow-y-auto px-5 py-4", tall && "min-h-0 flex-1 overscroll-contain")}>{children}</div>
          {footer ? <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div> : null}
        </div>
      ) : null}
    </dialog>
  );
}

export function Drawer({ open, onClose, title, children, footer, closeLabel, className, side = "right", description }: DialogProps & { side?: "left" | "right" | "bottom" }) {
  const { ref, mounted } = useDialog(open, onClose);
  const titleId = useId();
  const pos =
    side === "left"
      ? "sal-drawer-left mr-auto ml-0 h-dvh max-h-dvh w-[min(24rem,92vw)] rounded-r-[var(--radius-xl)]"
      : side === "bottom"
        ? "sal-drawer-bottom mt-auto mb-0 w-full max-w-none max-h-[88dvh] rounded-t-[var(--radius-xl)]"
        : "sal-drawer-right ml-auto mr-0 h-dvh max-h-dvh w-[min(28rem,94vw)] rounded-l-[var(--radius-xl)]";
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={cn("bg-white p-0 text-ink shadow-[var(--shadow-pop)] backdrop:bg-ink/45", pos, className)}
    >
      {mounted ? (
        <div className="flex h-full max-h-[inherit] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
            <div className="min-w-0">
              <h2 id={titleId} className="text-lg font-semibold">
                {title}
              </h2>
              {description ? <p className="mt-0.5 text-sm text-muted">{description}</p> : null}
            </div>
            <button type="button" onClick={onClose} className="-mr-2 grid size-10 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface hover:text-ink" aria-label={closeLabel}>
              <Icon name="close" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
          {footer ? <div className="border-t border-line px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div> : null}
        </div>
      ) : null}
    </dialog>
  );
}
