"use client";
// Search with suggestions (ARIA combobox). The catalogue is never loaded into the browser:
// suggestions come from /api/search/suggest, results from the server-rendered /search page.
// An empty focused field shows the recent searches of this browser (SearchHistoryPanel, a group of buttons right after
// the field: Tab or ↓ reaches it); submitted queries are saved there. Suggestion requests are debounced and the previous one is cancelled, so an old answer never replaces a newer one.
import { useEffect, useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Icon } from "../icons";
import { cn } from "../ui/cn";
import { SearchSubmitLabel } from "./SearchSubmitLabel";
import { SearchHistoryPanel } from "./SearchHistoryPanel";
import { useSite } from "./SiteProvider";
import { fmt, splitLocale } from "@/lib/i18n/config";
import { searchHistory, useSearchHistory } from "@/lib/client/search-history";

interface Suggestion {
  type: "variant" | "category";
  label: string;
  sublabel?: string;
  href: string;
}

/** Catalogue listing paths (without the locale prefix) whose own query, filters and sort the header search keeps. */
const LISTING = /^\/(?:search|catalog)(?:\/(?!item\/)[^/]+)?$/;

/**
 * The one search field of the site (header). On the catalogue, a section and the search results it shows the current
 * query, and a new search stays on that page with its sections, filters and sort (the page goes back to 1); elsewhere
 * it opens /search.
 *
 * No Suspense boundary here: every page with the header is dynamically rendered (`[locale]/layout.tsx`), so
 * useSearchParams is available during the server render. A boundary made React stream a placeholder field first and
 * swap in the real one after the page body, which threw away anything typed in between (and the focus).
 */
export function HeaderSearch({ idPrefix }: { idPrefix: string }) {
  const pathname = usePathname() || "/";
  const params = useSearchParams();
  const listing = LISTING.test(splitLocale(pathname).path);
  if (!listing) return <SearchBox idPrefix={idPrefix} />;
  const keep = new URLSearchParams(params.toString());
  keep.delete("q");
  keep.delete("page");
  return <SearchBox idPrefix={idPrefix} query={params.get("q") ?? ""} target={{ path: pathname, keep: keep.toString() }} />;
}

export function SearchBox({
  defaultValue = "",
  query,
  target,
  size = "md",
  autoFocus = false,
  idPrefix = "search",
}: {
  defaultValue?: string;
  /** The query of the page being shown; the field follows it (back/forward, "did you mean", reload). */
  query?: string;
  /** Where a search goes: this listing path with its other parameters; default /search. */
  target?: { path: string; keep: string };
  size?: "md" | "lg";
  autoFocus?: boolean;
  idPrefix?: string;
}) {
  const { t, locale, href } = useSite();
  const router = useRouter();
  const uid = useId();
  const listId = `${idPrefix}-${uid}-list`;
  const [value, setValue] = useState(query ?? defaultValue);
  // A new query in the URL (another search, Back, a "did you mean" link) replaces the text in the field.
  const [shownQuery, setShownQuery] = useState(query);
  if (query !== undefined && query !== shownQuery) {
    setShownQuery(query);
    setValue(query);
  }
  const [result, setResult] = useState<{ q: string; locale: string; items: Suggestion[]; didYouMean: string | null }>();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [pending, startTransition] = useTransition();
  const wrap = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const history = useSearchHistory();
  const historyId = `${idPrefix}-${uid}-history`;
  const q = value.trim();
  const showList = open && q.length >= 2;
  const showHistory = open && q.length === 0 && history.length > 0;
  // Escape returns focus to the field: that focus must not reopen the history (a click or typing does).
  const keepClosed = useRef(false);
  const closeHistory = () => {
    keepClosed.current = true;
    setOpen(false);
  };
  const matchingResult = result?.q === q && result.locale === locale ? result : undefined;
  const visible = matchingResult?.items ?? [];
  const total = visible.length + 1 + (matchingResult && matchingResult.items.length === 0 && matchingResult.didYouMean ? 1 : 0); // + "did you mean" + "all results"

  // On a slow connection the visitor can type before React hydrates the field. React keeps that text in the input
  // but not in our state (no change event is replayed), so the next render would erase it. Adopt it once on mount
  // and show the suggestions if the visitor is still in the field.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el || el.value === value) return;
    setValue(el.value);
    if (document.activeElement === el) setOpen(true);
    // Mount only: later changes arrive through onChange.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!showList) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      let items: Suggestion[] = [];
      let didYouMean: string | null = null;
      try {
        const res = await fetch(`/api/search/suggest?q=${encodeURIComponent(q.slice(0, 100))}&locale=${locale}`, { signal: ctrl.signal });
        if (res.ok) {
          const data = (await res.json()) as { items: Suggestion[]; didYouMean?: string | null };
          items = data.items;
          didYouMean = typeof data.didYouMean === "string" && data.didYouMean ? data.didYouMean : null;
        }
      } catch {
        /* aborted or offline */
      }
      if (ctrl.signal.aborted) return;
      setResult({ q, locale, items, didYouMean });
      setActive(-1);
    }, 220);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q, locale, showList]);

  useEffect(() => {
    if (!showList && !showHistory) return;
    const onDoc = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) {
        setOpen(false);
        setActive(-1);
      }
    };
    document.addEventListener("pointerdown", onDoc);
    return () => document.removeEventListener("pointerdown", onDoc);
  }, [showList, showHistory]);

  const go = (url: string) => {
    if (pending) return;
    setOpen(false);
    setActive(-1);
    startTransition(() => router.push(url));
  };
  /** A submitted search: saved to this browser's history, then the results page opens. */
  const search = (query: string) => {
    const clean = query.trim().slice(0, 100);
    // An empty search on a listing page clears the query there (filters and sort stay); elsewhere it does nothing.
    if (!clean) {
      if (target && shownQuery) go(target.keep ? `${target.path}?${target.keep}` : target.path);
      return;
    }
    searchHistory.add(clean);
    if (target) {
      const p = new URLSearchParams(target.keep);
      p.set("q", clean);
      go(`${target.path}?${p.toString()}`);
    } else go(`${href("/search")}?q=${encodeURIComponent(clean)}`);
  };
  const didYouMean = matchingResult && matchingResult.items.length === 0 ? matchingResult.didYouMean : null;

  return (
    <form
      ref={wrap}
      role="search"
      action={href("/search")}
      method="get"
      className="relative w-full"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          setOpen(false);
          setActive(-1);
        }
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (showList && active >= 0 && active < visible.length) return go(visible[active].href);
        if (showList && didYouMean && active === visible.length) return search(didYouMean);
        search(q);
      }}
    >
      <label htmlFor={`${idPrefix}-${uid}`} className="sr-only">
        {t.header.searchLabel}
      </label>
      {/* One rounded shell holds the field and the button (nested corners: see .sal-search-shell in globals.css). */}
      <div className="sal-search-shell">
        <div className="relative min-w-0 flex-1">
          <Icon name="search" size={20} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input
            id={`${idPrefix}-${uid}`}
            name="q"
            type="search"
            role="combobox"
            aria-expanded={showList}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={showList && active >= 0 && active < total ? `${listId}-${active}` : undefined}
            autoComplete="off"
            enterKeyHint="search"
            maxLength={100}
            ref={input}
            autoFocus={autoFocus}
            value={value}
            placeholder={t.header.searchPlaceholder}
            onChange={(e) => {
              setValue(e.target.value);
              setActive(-1);
              setOpen(true);
            }}
            onFocus={() => {
              if (keepClosed.current) keepClosed.current = false;
              else setOpen(true);
            }}
            onClick={() => setOpen(true)}
            onKeyDown={(e) => {
              if (showHistory && e.key === "ArrowDown") {
                e.preventDefault();
                wrap.current?.querySelector<HTMLButtonElement>("[data-history-query]")?.focus();
                return;
              }
              if (showHistory && e.key === "Escape") {
                e.preventDefault();
                closeHistory();
                return;
              }
              if (q.length < 2) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setOpen(true);
                setActive((a) => (a + 1) % total);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setOpen(true);
                setActive((a) => (a <= 0 ? total - 1 : a - 1));
              } else if (e.key === "Escape" && showList) {
                e.preventDefault();
                setOpen(false);
                setActive(-1);
              }
            }}
            className={cn(
              "sal-search-input w-full pr-2 pl-10 text-ink placeholder:text-muted/85",
              size === "lg" ? "h-12 text-[1.05rem]" : "h-11 text-base",
            )}
          />
        </div>
        <button
          type="submit"
          aria-busy={pending || undefined}
          className={cn("sal-search-submit shrink-0 bg-brand-600 px-4 font-semibold text-white hover:bg-brand-700", size === "lg" ? "h-12" : "h-11 min-w-11 text-sm")}
        >
          <SearchSubmitLabel pending={pending}>{t.header.searchSubmit}</SearchSubmitLabel>
        </button>
      </div>
      <div data-open={showList || undefined} inert={!showList} className="sal-dropdown absolute inset-x-0 top-full z-50 mt-2 overflow-hidden rounded-[var(--radius-lg)] border border-line bg-white shadow-[var(--shadow-pop)]">
        <ul id={listId} role="listbox" aria-label={t.search.suggestionsLabel} className="max-h-[60vh] overflow-y-auto py-1.5">
          {matchingResult && visible.length === 0 ? (
            <li className="px-4 py-3 text-sm text-muted" role="presentation">
              {t.search.noSuggestions}
            </li>
          ) : null}
          {visible.map((s, i) => (
            <li
              key={`${s.type}-${s.href}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={active === i}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => go(s.href)}
              onMouseEnter={() => setActive(i)}
              className={cn("flex cursor-pointer items-center gap-3 px-4 py-2.5 transition-colors", active === i && "bg-brand-50")}
            >
              <Icon name={s.type === "category" ? "grid" : "search"} size={18} className="shrink-0 text-muted" />
              <span className="min-w-0">
                <span className="block truncate text-[0.95rem] text-ink">{s.label}</span>
                {s.sublabel ? <span className="block truncate text-xs text-muted">{s.sublabel}</span> : null}
              </span>
            </li>
          ))}
          {didYouMean ? (
            <li
              id={`${listId}-${visible.length}`}
              role="option"
              aria-selected={active === visible.length}
              aria-label={`${t.search.didYouMean} ${didYouMean}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => search(didYouMean)}
              onMouseEnter={() => setActive(visible.length)}
              className={cn("flex cursor-pointer items-center gap-3 px-4 py-2.5 transition-colors", active === visible.length && "bg-brand-50")}
            >
              <Icon name="search" size={18} className="shrink-0 text-muted" />
              <span className="min-w-0 truncate text-[0.95rem] text-ink">
                {t.search.didYouMean} <span className="font-semibold text-brand-700">{didYouMean}</span>
              </span>
            </li>
          ) : null}
          <li
            id={`${listId}-${total - 1}`}
            role="option"
            aria-selected={active === total - 1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => search(q)}
            onMouseEnter={() => setActive(total - 1)}
            className={cn("flex cursor-pointer items-center gap-3 border-t border-line px-4 py-2.5 font-semibold text-brand-700 transition-colors", active === total - 1 && "bg-brand-50")}
          >
            <Icon name="chevronRight" size={18} className="shrink-0" />
            <span className="truncate">{fmt(t.search.allResults, { q: q.slice(0, 60) })}</span>
          </li>
        </ul>
      </div>
      <SearchHistoryPanel
        id={historyId}
        open={showHistory}
        inputRef={input}
        onPick={(query) => {
          setValue(query);
          search(query);
        }}
        onClose={closeHistory}
      />
    </form>
  );
}
