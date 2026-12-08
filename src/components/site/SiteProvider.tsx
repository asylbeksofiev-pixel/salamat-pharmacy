"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { Dictionary, Locale } from "@/lib/i18n";
import { fmt, localizedPath } from "@/lib/i18n/config";
import { ToastProvider, useToast } from "../ui/Toast";
import { Modal } from "../ui/Dialog";
import { Button } from "../ui/Button";
import { cartStore } from "@/lib/client/stores";
import { pharmacyPromptSeen, rememberPharmacyPromptSeen } from "@/lib/pharmacy-prompt";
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

interface SiteContextValue {
  locale: Locale;
  t: Dictionary;
  pharmacy: PickerPharmacy | null;
  pharmacies: PickerPharmacy[];
  helpline: string;
  showDemo: boolean;
  /** Cart and pickup requests are available (priced SKUs, or catalogue products sent "to be confirmed"). */
  orderingEnabled: boolean;
  pickerConfig: PickerConfig;
  openPharmacyPicker: () => void;
  selectPharmacy: (id: string) => Promise<void>;
  href: (path: string) => string;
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

function SiteInner({ locale, t, pharmacy, pharmacies, helpline, showDemo, orderingEnabled, stalePharmacy, pickerConfig, children }: Parameters<typeof SiteProvider>[0]) {
  const router = useRouter();
  const toast = useToast();
  const pathname = usePathname();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<PickerMode>("change");
  // The automatic prompt is shown at most once per page session; closing it is remembered (see lib/pharmacy-prompt).
  const autoShown = useRef(false);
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

  // First visit (no pharmacy, prompt never closed) or a saved pharmacy that no longer exists: open the picker once,
  // a moment after the page is shown. Nothing is requested from the browser or from maps services here.
  const noPharmacy = pharmacy === null;
  useEffect(() => {
    if (!noPharmacy || autoShown.current || pickerOpen) return;
    if (/\/order\/success\//.test(pathname ?? "")) return;
    if (!stalePharmacy && pharmacyPromptSeen()) return;
    const timer = window.setTimeout(() => {
      autoShown.current = true;
      setPickerMode(stalePharmacy ? "stale" : "first");
      setPickerOpen(true);
    }, 700);
    return () => window.clearTimeout(timer);
  }, [noPharmacy, stalePharmacy, pathname, pickerOpen]);

  const closePicker = useCallback(() => {
    setPickerOpen(false);
    // Closing without a choice is respected: the header chip stays the way back.
    if (pickerMode !== "change") rememberPharmacyPromptSeen();
  }, [pickerMode]);

  const openPharmacyPicker = useCallback(() => {
    setPickerMode(noPharmacy && stalePharmacy ? "stale" : "change");
    setPickerOpen(true);
  }, [noPharmacy, stalePharmacy]);

  const value = useMemo<SiteContextValue>(
    () => ({
      locale,
      t,
      pharmacy,
      pharmacies,
      helpline,
      showDemo,
      orderingEnabled,
      pickerConfig,
      openPharmacyPicker,
      selectPharmacy,
      href: (path: string) => localizedPath(locale, path),
    }),
    [locale, t, pharmacy, pharmacies, helpline, showDemo, orderingEnabled, pickerConfig, openPharmacyPicker, selectPharmacy],
  );

  return (
    <SiteContext.Provider value={value}>
      {children}
      <PharmacyPicker open={pickerOpen} mode={pickerMode} pendingId={pendingId} onClose={closePicker} />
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
