"use client";
// Submit button for the plain GET filter forms of the admin panel ("Показать", "Найти"). Such a form loads a new page
// the ordinary way, so React has no pending state for it: the button shows a spinner from the moment the form is sent
// until the next page replaces this one. Coming back with the browser's Back button (page restored from the
// back/forward cache) shows it idle again.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Spinner } from "../ui/Button";
import { cn } from "../ui/cn";

export const filterButtonCls =
  "inline-flex h-10 items-center justify-center gap-2 rounded-[var(--radius-md)] bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 aria-busy:cursor-progress";

export function PendingSubmit({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const onSubmit = (e: SubmitEvent) => {
      if (!e.defaultPrevented) setPending(true);
    };
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setPending(false);
    };
    form.addEventListener("submit", onSubmit);
    window.addEventListener("pageshow", onShow);
    return () => {
      form.removeEventListener("submit", onSubmit);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);
  return (
    <button ref={ref} type="submit" aria-busy={pending || undefined} className={cn(filterButtonCls, className)}>
      {pending ? <Spinner className="size-4" /> : null}
      {children}
    </button>
  );
}
