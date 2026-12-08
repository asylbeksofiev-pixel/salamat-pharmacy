"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { Icon, isIconName } from "../icons";
import { cn } from "../ui/cn";
import { Drawer } from "../ui/Dialog";
import { useSite } from "./SiteProvider";
import { cartTotals, useCart, useFavorites, useHydrated } from "@/lib/client/stores";
import { cartSummary } from "@/lib/cart-summary";
import { fmt, LOCALE_COOKIE, localeLabels, localeNames, localizedPath, locales, splitLocale, type Locale } from "@/lib/i18n/config";
import { formatPhone, telHref } from "@/lib/format";
import { CART_BUMP_EVENT } from "@/lib/client/fly-to-cart";

/** Counts "item landed in the cart" events so the cart icon can replay its bump animation each time. */
function useCartBump(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const on = () => setN((x) => x + 1);
    window.addEventListener(CART_BUMP_EVENT, on);
    return () => window.removeEventListener(CART_BUMP_EVENT, on);
  }, []);
  return n;
}

/**
 * Props for a link that behaves as a button once JavaScript has loaded.
 * Before hydration (slow mobile networks) the link still works and opens the fallback page.
 */
function enhancedButton(onActivate: () => void) {
  return {
    role: "button" as const,
    onClick: (e: ReactMouseEvent<HTMLAnchorElement>) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      onActivate();
    },
    onKeyDown: (e: ReactKeyboardEvent<HTMLAnchorElement>) => {
      if (e.key === " ") {
        e.preventDefault();
        onActivate();
      }
    },
  };
}

export interface MenuCategory {
  slug: string;
  name: string;
  iconKey: string | null;
  children: { slug: string; name: string }[];
}

/**
 * RU / KZ / EN. The white pill slides to the chosen language at once (optimistic), then the page is fetched with
 * a client navigation, so the current page stays on screen until the translated one is ready (no blank flash).
 * The current path, search query, filters and hash are kept. Without JavaScript the plain link
 * (?lang=xx → proxy sets the cookie and redirects) still works.
 */
export function LanguageSwitcher({ className }: { className?: string }) {
  const { locale, t } = useSite();
  const router = useRouter();
  const pathname = usePathname() || "/";
  const { path } = splitLocale(pathname);
  const [pending, startTransition] = useTransition();
  const [chosen, setChosen] = useState<Locale | null>(null);
  // Once the new locale has arrived (or the navigation was abandoned), the context is the source of truth again.
  const shown = pending && chosen ? chosen : locale;
  const index = locales.indexOf(shown);
  return (
    <div
      className={cn("relative grid grid-cols-3 rounded-full bg-surface p-0.5", className)}
      style={{ ["--lang-i" as string]: index }}
      role="group"
      aria-label={t.common.language}
      aria-busy={pending || undefined}
    >
      <span aria-hidden="true" className="sal-lang-pill pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc((100%-0.25rem)/3)] rounded-full bg-white shadow-sm" />
      {locales.map((l) => {
        const current = l === locale;
        return (
          <a
            key={l}
            href={`${localizedPath(l, path)}?lang=${l}`}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              if (l === locale && !pending) return;
              const params = new URLSearchParams(window.location.search);
              params.delete("lang");
              const query = params.toString();
              const target = `${localizedPath(l, path)}${query ? `?${query}` : ""}${window.location.hash}`;
              try {
                document.cookie = `${LOCALE_COOKIE}=${l}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
              } catch {
                /* cookies blocked: the URL still carries the language */
              }
              setChosen(l);
              startTransition(() => router.push(target, { scroll: false }));
            }}
            hrefLang={l}
            lang={l}
            aria-current={current ? "true" : undefined}
            title={localeNames[l]}
            className={cn(
              "relative z-[1] grid min-h-8 min-w-10 place-items-center rounded-full px-2.5 text-xs font-bold tracking-wide transition-colors duration-200",
              "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-600",
              l === shown ? "text-brand-700" : "text-muted hover:text-ink",
            )}
          >
            <span className="sr-only">{localeNames[l]}</span>
            <span aria-hidden="true">{localeLabels[l]}</span>
          </a>
        );
      })}
    </div>
  );
}

export function PharmacyChip({ compact = false }: { compact?: boolean }) {
  const { pharmacy, t, openPharmacyPicker, href } = useSite();
  return (
    <a
      href={href("/pharmacies")}
      aria-haspopup="dialog"
      {...enhancedButton(openPharmacyPicker)}
      className={cn(
        "flex min-w-0 items-center gap-2 rounded-[var(--radius-md)] text-left transition-colors",
        compact ? "w-full border border-line px-3 py-2" : "max-w-[15rem] px-2.5 py-1.5 hover:bg-surface",
        pharmacy ? "" : "text-brand-700",
      )}
    >
      <Icon name="pin" size={20} className={cn("shrink-0", pharmacy ? "text-brand-600" : "text-accent-500")} />
      <span className="min-w-0">
        <span className="block text-[0.72rem] leading-tight text-muted">{pharmacy ? t.header.yourPharmacy : t.common.pharmacies}</span>
        <span className="block truncate text-sm leading-tight font-semibold">{pharmacy ? pharmacy.address : t.header.selectPharmacy}</span>
      </span>
    </a>
  );
}

export function HeaderCounters() {
  const { t, href, locale, orderingEnabled } = useSite();
  const hydrated = useHydrated();
  const bump = useCartBump();
  const totals = cartTotals(useCart());
  const favs = useFavorites().length;
  // The badge shows positions (different products); the label says both: "1 позиция · 2 шт.".
  const c = hydrated ? totals.positions : 0;
  const f = hydrated ? favs : 0;
  return (
    <div className="flex items-center gap-1">
      <Link href={href("/favorites")} className="relative hidden size-11 place-items-center rounded-[var(--radius-md)] text-ink-soft transition-[background-color,color,scale] duration-200 hover:bg-surface hover:text-ink motion-safe:active:scale-95 md:grid" aria-label={`${t.common.favorites}${f ? `. ${fmt(t.header.favoritesCount, { count: f })}` : ""}`}>
        <Icon name="heart" />
        {f ? <span key={f} className="sal-favorite-badge absolute -top-0.5 -right-0.5 grid min-w-5 place-items-center rounded-full bg-brand-600 px-1 text-[0.7rem] leading-5 font-bold text-white" aria-hidden="true">{f}</span> : null}
      </Link>
      {orderingEnabled ? (
        <Link
          href={href("/cart")}
          className="relative flex h-11 min-w-11 items-center justify-center gap-3.5 rounded-[var(--radius-md)] px-2.5 text-ink-soft transition-[background-color,color,scale] duration-200 hover:bg-surface hover:text-ink motion-safe:active:scale-95"
          aria-label={`${t.common.cart}${c ? `. ${fmt(t.header.cartSummary, { summary: cartSummary(t, locale, totals) })}` : ""}`}
        >
          <span className="relative" data-cart-target>
            <span key={`icon-${bump}`} className={cn("grid place-items-center", bump > 0 && "sal-cart-bump")}>
              <Icon name="cart" />
            </span>
            {c ? <span key={`count-${c}`} className="sal-badge-bump absolute -top-2 -right-2.5 grid min-w-5 place-items-center rounded-full bg-accent-500 px-1 text-[0.7rem] leading-5 font-bold text-white" aria-hidden="true">{c}</span> : null}
          </span>
          <span className="hidden text-sm font-semibold lg:inline">{t.common.cart}</span>
        </Link>
      ) : null}
    </div>
  );
}

export function CatalogMenu({ categories }: { categories: MenuCategory[] }) {
  const { t, href } = useSite();
  const plain = categories.length === 0;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const [lastPath, setLastPath] = useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setOpen(false);
  }
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (ref.current?.contains(document.activeElement)) ref.current.querySelector("a")?.focus();
      setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  if (plain) {
    // No category data yet: the catalogue is a single searchable list.
    return (
      <Link href={href("/catalog")} className="hidden h-12 items-center gap-2 rounded-[var(--radius-lg)] bg-brand-600 px-4 font-semibold text-white transition-colors hover:bg-brand-700 active:scale-[0.98] md:flex">
        <Icon name="grid" size={20} />
        {t.common.catalog}
      </Link>
    );
  }
  return (
    <div ref={ref} className="relative hidden md:block" onBlur={(e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
    }}>
      <a
        href={href("/catalog")}
        aria-expanded={open}
        aria-controls="catalog-menu"
        {...enhancedButton(() => setOpen((o) => !o))}
        className="flex h-12 items-center gap-2 rounded-[var(--radius-lg)] bg-brand-600 px-4 font-semibold text-white transition-colors hover:bg-brand-700"
      >
        <Icon name={open ? "close" : "grid"} size={20} />
        {t.common.catalog}
      </a>
      <div id="catalog-menu" data-open={open || undefined} inert={!open} className="sal-dropdown absolute top-full left-0 z-50 mt-2 w-[min(46rem,calc(100vw-3rem))] rounded-[var(--radius-xl)] border border-line bg-white p-3 shadow-[var(--shadow-pop)]">
        <ul className="grid grid-cols-2 gap-1">
          {categories.map((c) => (
            <li key={c.slug}>
              <Link href={href(`/catalog/${c.slug}`)} className="flex items-center gap-3 rounded-[var(--radius-md)] px-3 py-2.5 hover:bg-brand-50">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700">
                  <Icon name={isIconName(c.iconKey) ? c.iconKey : "box"} size={20} />
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold text-ink">{c.name}</span>
                  {c.children.length ? <span className="block truncate text-xs text-muted">{c.children.map((x) => x.name).join(", ")}</span> : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <div className="mt-2 border-t border-line px-3 pt-3">
          <Link href={href("/catalog")} className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">
            {t.catalog.allCategories}
            <Icon name="chevronRight" size={16} />
          </Link>
        </div>
      </div>
    </div>
  );
}

export function MobileMenu({ categories }: { categories: MenuCategory[] }) {
  const { t, href, helpline } = useSite();
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const [lastPath, setLastPath] = useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setOpen(false);
  }
  const links = [
    { href: "/pharmacies", label: t.common.pharmacies, icon: "store" as const },
    { href: "/promotions", label: t.common.promotions, icon: "tag" as const },
    { href: "/favorites", label: t.common.favorites, icon: "heart" as const },
    { href: "/orders", label: t.myOrders.title, icon: "history" as const },
    { href: "/about", label: t.common.about, icon: "info" as const },
    { href: "/help", label: t.common.help, icon: "question" as const },
    { href: "/contacts", label: t.common.contacts, icon: "phone" as const },
  ];
  return (
    <>
      <a href={href("/catalog")} {...enhancedButton(() => setOpen(true))} className="grid size-11 shrink-0 place-items-center rounded-[var(--radius-md)] text-ink hover:bg-surface md:hidden" aria-label={t.common.menu} aria-haspopup="dialog">
        <Icon name="menu" />
      </a>
      <Drawer open={open} onClose={() => setOpen(false)} title={t.common.menu} closeLabel={t.common.closeMenu} side="left">
        <div className="flex flex-col gap-5">
          <PharmacyChip compact />
          <LanguageSwitcher className="self-start" />
          <nav aria-label={t.common.catalog}>
            <p className="mb-2 text-xs font-bold tracking-wider text-muted uppercase">{t.common.catalog}</p>
            <Link href={href("/catalog")} className="flex items-center gap-3 rounded-[var(--radius-md)] px-2 py-2.5 font-semibold text-brand-800 hover:bg-surface">
              <Icon name="grid" size={20} className="text-brand-600" />
              {t.items.allProducts}
            </Link>
            <ul className="flex flex-col">
              {categories.map((c) => (
                <li key={c.slug}>
                  <Link href={href(`/catalog/${c.slug}`)} className="flex items-center gap-3 rounded-[var(--radius-md)] px-2 py-2.5 hover:bg-surface">
                    <Icon name={isIconName(c.iconKey) ? c.iconKey : "box"} size={20} className="text-brand-600" />
                    <span className="font-medium">{c.name}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <nav aria-label={t.footer.sections}>
            <ul className="flex flex-col border-t border-line pt-3">
              {links.map((l) => (
                <li key={l.href}>
                  <Link href={href(l.href)} className="flex items-center gap-3 rounded-[var(--radius-md)] px-2 py-2.5 hover:bg-surface">
                    <Icon name={l.icon} size={20} className="text-muted" />
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <a href={telHref(helpline)} className="flex items-center gap-3 rounded-[var(--radius-lg)] bg-brand-50 p-3 text-brand-800">
            <Icon name="phone" />
            <span>
              <span className="block text-xs">{t.common.helpline}</span>
              <span className="block font-semibold">{formatPhone(helpline)}</span>
            </span>
          </a>
        </div>
      </Drawer>
    </>
  );
}

export function MobileBottomNav() {
  const { t, href, locale, orderingEnabled } = useSite();
  const pathname = usePathname() || "/";
  const hydrated = useHydrated();
  const totals = cartTotals(useCart());
  const count = totals.positions;
  const favs = useFavorites().length;
  const bump = useCartBump();
  const { path } = splitLocale(pathname);
  const items = [
    { href: "/", label: t.common.home, icon: "home" as const, match: (p: string) => p === "/" },
    { href: "/catalog", label: t.common.catalog, icon: "grid" as const, match: (p: string) => p.startsWith("/catalog") || p.startsWith("/product") || p.startsWith("/search") },
    { href: "/pharmacies", label: t.common.pharmacies, icon: "store" as const, match: (p: string) => p.startsWith("/pharmacies") },
    { href: "/favorites", label: t.common.favorites, icon: "heart" as const, match: (p: string) => p.startsWith("/favorites"), badge: hydrated ? favs : 0 },
    ...(orderingEnabled
      ? [{ href: "/cart", label: t.common.cart, icon: "cart" as const, match: (p: string) => p.startsWith("/cart") || p.startsWith("/checkout"), badge: hydrated ? count : 0 }]
      : []),
  ];
  const activeIndex = items.findIndex((it) => it.match(path));
  // The tapped item lights up at once (before the page arrives); the bounce plays when the section changes,
  // including Back/Forward, but not on the first load or when the active item is tapped again.
  const [nav, setNav] = useState({ shown: activeIndex, tapped: null as number | null, pulse: 0 });
  if (activeIndex !== nav.shown) {
    setNav((s) => ({ shown: activeIndex, tapped: null, pulse: s.tapped === activeIndex ? s.pulse : s.pulse + 1 }));
  }
  const lit = nav.tapped ?? activeIndex;
  // Publish the real height (including the safe area) so bars and toasts above it never overlap it.
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = navRef.current;
    if (!el || !("ResizeObserver" in window)) return;
    const root = document.documentElement;
    const ro = new ResizeObserver(() => root.style.setProperty("--sal-bottom-nav-h", `${el.offsetHeight}px`));
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--sal-bottom-nav-h");
    };
  }, []);
  return (
    <nav ref={navRef} aria-label={t.common.menu} style={{ viewTransitionName: "bottom-nav" }} className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden" lang={locale}>
      <ul className={cn("sal-bn grid", items.length === 5 ? "grid-cols-5" : "grid-cols-4")}>
        {items.map((it, i) => {
          const active = i === activeIndex;
          const on = i === lit;
          return (
            <li key={it.href}>
              <Link
                href={href(it.href)}
                aria-current={active ? "page" : undefined}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                  if (i !== lit) setNav((s) => ({ ...s, tapped: i, pulse: s.pulse + 1 }));
                }}
                className={cn(
                  "group flex touch-manipulation flex-col items-center gap-0.5 rounded-[var(--radius-md)] pt-1.5 pb-2 text-[0.68rem] font-medium transition-colors duration-200 select-none [-webkit-tap-highlight-color:transparent]",
                  "focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-brand-600",
                  on ? "text-brand-700" : "text-muted",
                )}
              >
                <span
                  key={on ? `on-${nav.pulse}` : "off"}
                  data-cart-target={it.href === "/cart" || undefined}
                  className={cn(
                    "relative grid h-7 w-12 max-w-full place-items-center rounded-full transition-[background-color,transform] duration-200 group-active:scale-90",
                    on && "bg-brand-50",
                    on && nav.pulse > 0 && "sal-nav-pill",
                  )}
                >
                  <span key={it.href === "/cart" ? `b-${bump}` : undefined} className={cn("grid place-items-center", on && nav.pulse > 0 && "sal-nav-bounce", it.href === "/cart" && bump > 0 && "sal-cart-bump")}>
                    <Icon name={it.icon} size={22} />
                  </span>
                  {it.badge ? <span key={`count-${it.badge}`} className="sal-badge-bump absolute -top-1 right-1 grid min-w-4.5 place-items-center rounded-full bg-accent-500 px-1 text-[0.62rem] leading-[1.125rem] font-bold text-white" aria-hidden="true">{it.badge}</span> : null}
                </span>
                <span className={cn("sal-bn-label max-w-full truncate px-0.5", on && "font-semibold")}>{it.label}</span>
                {it.href === "/cart" && it.badge ? <span className="sr-only">. {fmt(t.header.cartSummary, { summary: cartSummary(t, locale, totals) })}</span> : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
