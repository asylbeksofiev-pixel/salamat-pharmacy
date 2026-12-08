"use client";
// Section menu of the admin panel on phones and tablets (the sidebar is hidden below 1024 px). A <details> disclosure,
// so it works before scripts load; with scripts it also closes after a section is chosen, on Escape (focus goes back to
// the button) and on a tap outside it.
import { useEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Icon } from "../icons";

export function AdminMobileMenu({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const path = usePathname();
  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [path]);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const el = ref.current;
      if (el?.open && !el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, []);
  return (
    <details
      ref={ref}
      className="sal-admin-menu relative lg:hidden"
      onKeyDown={(e) => {
        if (e.key === "Escape" && ref.current?.open) {
          e.preventDefault();
          ref.current.open = false;
          ref.current.querySelector("summary")?.focus();
        }
      }}
    >
      <summary className="flex h-10 cursor-pointer list-none items-center gap-2 rounded-[var(--radius-md)] border border-line px-3 text-sm font-semibold transition-colors hover:border-brand-600 hover:bg-surface [&::-webkit-details-marker]:hidden">
        <Icon name="menu" size={18} /> Меню
      </summary>
      <nav aria-label="Разделы админ-панели" className="absolute top-12 left-0 z-40 max-h-[calc(100dvh-5rem)] w-64 overflow-y-auto rounded-[var(--radius-lg)] border border-line bg-white p-2 shadow-[var(--shadow-pop)]">
        {children}
      </nav>
    </details>
  );
}
