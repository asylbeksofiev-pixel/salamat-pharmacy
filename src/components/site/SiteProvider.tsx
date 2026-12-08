"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { Dictionary, Locale } from "@/lib/i18n";
import { fmt, localizedPath } from "@/lib/i18n/config";
import { ToastProvider, useToast } from "../ui/Toast";
import { Modal } from "../ui/Dialog";
import { Button } from "../ui/Button";
import { cartStore } from "@/lib/client/stores";
import { promptDue, rememberPrompt } from "@/lib/pharmacy-prompt";
import { PharmacyPicker, type PickerMode } from "../pharmacy/PharmacyPicker";

export interface PickerPharmacy {
  id: string;
  slug: string;
  address: string;
  phones: string[];
  open: boolean | null;
  acceptsOrders: boolean;
  city: string;
  /** Branch coordinates (public data); null when not confirmed yet. */
  lat: number | null;
  lng: number | null;
  /** Pharmacy page, without the language prefix. */
  href: string;
}

/** Address search and map settings decided on the server (no secrets: the maps key is a browser key, restricted by site). */
export interface PickerConfig {
  provider: "yandex" | "nominatim" | "off";
  suggestions: boolean;
  /** Yandex JavaScript API key; empty = keyless map widget. */
  mapsKey: string;
}

/** Order help line from the settings (admin → Настройки → «Помощь с заказом»); phone null = not provided yet. */
export interface OrderHelpInfo {
  phone: string | null;
  hours: string | null;
}

interface SiteContextValue {
  locale: Locale;
  t: Dictionary;
  pharmacy: PickerPharmacy | null;
  pharmacies: PickerPharmacy[];
  helpline: string;
  orderHelp: OrderHelpInfo;
  showDemo: boolean;
  /** Cart and pickup requests are available (priced SKUs, or catalogue products sent "to be confirmed"). */
  orderingEnabled: boolean;
  pickerConfig: PickerConfig;
  openPharmacyPicker: () => void;
  selectPharmacy: (id: string) => Promise<void>;
  href: (path: string) => string;
}

const AUTO_DELAY_MS = 700;
const AUTO_RETRY_MS = 2_000;
/** Pages where a popup would interrupt an order: cart, checkout, order status. */
const BUSY_PAGE = /\/(cart|checkout|order)(\/|$)/;

/** The visitor is in the middle of something: typing, another dialog, or the tab is in the background. */
function visitorBusy(): boolean {
  if (document.visibilityState === "hidden") return true;
  if (document.querySelector("dialog[open]")) return true;
  const el = document.activeElement;
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && !["button", "checkbox", "radio", "submit", "reset"].includes(el.type));
}

const SiteContext = createContext<SiteContextValue | null>(null);

export function useSite(): SiteContextValue {
  const v = useContext(SiteContext);
  if (!v) throw new Error("useSite outside SiteProvider");
  return v;
}

export function SiteProvider(props: {
  locale: Locale;
  t: Dictionary;
  pharmacy: PickerPharmacy | null;
  pharmacies: PickerPharmacy[];
  helpline: string;
  orderHelp: OrderHelpInfo;
  showDemo: boolean;
  orderingEnabled: boolean;
  /** The browser holds a pharmacy that is closed or removed: the visitor is asked to choose another. */
  stalePharmacy: boolean;
  pickerConfig: PickerConfig;
  children: ReactNode;
}) {
  return (
    <ToastProvider closeLabel={props.t.common.close}>
      <SiteInner {...props} />
    </ToastProvider>
  );
}

function SiteInner({ locale, t, pharmacy, pharmacies, helpline, orderHelp, showDemo, orderingEnabled, stalePharmacy, pickerConfig, children }: Parameters<typeof SiteProvider>[0]) {
  const router = useRouter();
  const toast = useToast();
  const pathname = usePathname();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<PickerMode>("change");
  // The dialog opens by itself at most once per page load, and only when lib/pharmacy-prompt says the hour is over.
  const autoShown = useRef(false);
  // The dialog on screen was opened automatically: closing or confirming it restarts the hour.
  const autoOpen = useRef(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const doSelect = useCallback(
    async (id: string) => {
      setPendingId(id);
      try {
        const res = await fetch("/api/pharmacy", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pharmacyId: id }),
        });
        if (!res.ok) throw new Error();
        if (autoOpen.current) {
          autoOpen.current = false;
          rememberPrompt();
        }
        setPickerOpen(false);
        setConfirmId(null);
        const p = pharmacies.find((x) => x.id === id);
        if (p) toast(`${t.header.yourPharmacy}: ${p.address}`);
        router.refresh();
      } catch {
        toast(t.errors.errorText, "error");
      } finally {
        setPendingId(null);
      }
    },
    [pharmacies, router, t, toast],
  );

  const selectPharmacy = useCallback(
    async (id: string) => {
      if (pharmacy?.id === id) {
        if (autoOpen.current) {
          autoOpen.current = false;
          rememberPrompt();
        }
        setPickerOpen(false);
        return;
      }
      // Warn before the cart is recalculated for another pharmacy.
      if (pharmacy && cartStore.get().length > 0) {
        setConfirmId(id);
        return;
      }
      await doSelect(id);
    },
    [doSelect, pharmacy],
  );

  // Automatic showing (see lib/pharmacy-prompt): on the first visit, then not more often than once an hour, counted
  // from the last automatic show or its closing. Never on the cart, checkout and order pages, never over another
  // dialog and never while the visitor is typing: then it waits and tries again. Nothing is requested from the
  // browser or from maps services here.
  //   * no pharmacy → the full picker ("Choose a pharmacy");
  //   * the saved pharmacy is closed or removed → the picker that says so;
  //   * a pharmacy is chosen → the short "Your pharmacy: …" card (Continue / Change), the choice is kept.
  const hasPharmacy = pharmacy !== null;
  useEffect(() => {
    if (autoShown.current || pickerOpen) return;
    if (BUSY_PAGE.test(pathname ?? "")) return;
    let timer = 0;
    const attempt = () => {
      if (!promptDue()) return;
      if (visitorBusy()) {
        timer = window.setTimeout(attempt, AUTO_RETRY_MS);
        return;
      }
      autoShown.current = true;
      autoOpen.current = true;
      rememberPrompt();
      setPickerMode(hasPharmacy ? "current" : stalePharmacy ? "stale" : "first");
      setPickerOpen(true);
    };
    timer = window.setTimeout(attempt, AUTO_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [hasPharmacy, stalePharmacy, pathname, pickerOpen]);

  const closePicker = useCallback(() => {
    setPickerOpen(false);
    // Closing is respected: the header chip stays the way back, and the hour starts again from now.
    if (autoOpen.current) {
      autoOpen.current = false;
      rememberPrompt();
    }
  }, []);

  const openPharmacyPicker = useCallback(() => {
    setPickerMode(!hasPharmacy && stalePharmacy ? "stale" : "change");
    setPickerOpen(true);
  }, [hasPharmacy, stalePharmacy]);

  const value = useMemo<SiteContextValue>(
    () => ({
      locale,
      t,
      pharmacy,
      pharmacies,
      helpline,
      orderHelp,
      showDemo,
      orderingEnabled,
      pickerConfig,
      openPharmacyPicker,
      selectPharmacy,
      href: (path: string) => localizedPath(locale, path),
    }),
    [locale, t, pharmacy, pharmacies, helpline, orderHelp, showDemo, orderingEnabled, pickerConfig, openPharmacyPicker, selectPharmacy],
  );

  return (
    <SiteContext.Provider value={value}>
      {children}
      <PharmacyPicker open={pickerOpen} mode={pickerMode} pendingId={pendingId} onClose={closePicker} onChangeMode={setPickerMode} />
      <Modal
        open={confirmId !== null}
        onClose={() => setConfirmId(null)}
        title={t.pharmacy.switchWarningTitle}
        closeLabel={t.common.close}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirmId(null)}>
              {t.common.cancel}
            </Button>
            <Button loading={pendingId !== null} onClick={() => confirmId && doSelect(confirmId)}>
              {t.pharmacy.switchConfirm}
            </Button>
          </>
        }
      >
        <p className="text-ink-soft">{t.pharmacy.switchWarning}</p>
        {confirmId ? (
          <p className="mt-3 font-semibold">{fmt("{a} → {b}", { a: pharmacy?.address ?? "", b: pharmacies.find((p) => p.id === confirmId)?.address ?? "" })}</p>
        ) : null}
      </Modal>
    </SiteContext.Provider>
  );
}
