"use client";
// The one pharmacy chooser of the site: it opens on the first visit, from the header chip, from "choose a pharmacy"
// buttons on product pages and in the cart (all go through useSite().openPharmacyPicker), and when the saved pharmacy
// is gone. Choosing always goes through useSite().selectPharmacy (cookie + cart warning + refresh).
//
//   * Address search (NearestByAddress, dialog variant → /api/pharmacy/nearest): distances are straight lines, so the
//     first pharmacy is "nearest by distance", never "fastest by road". The typed address lives only in this dialog's
//     state; it is not stored, not put into URLs and not sent anywhere except the geocoder.
//   * "Use my location": the browser asks for permission only after the button is pressed; the position stays in
//     the browser and is used to order the list.
//   * One list of all pharmacies (works without any map) and a map tab. The map is requested only on that tab and
//     only after "Show map"; markers and cards are linked through `active`.
//   * Nearest does not mean "has the product": availability is confirmed separately (said in the dialog).
import { useRef, useState, type KeyboardEvent } from "react";
import { fmt, dataLang, localeTags } from "@/lib/i18n/config";
import { formatPhone, telHref } from "@/lib/format";
import { formatDistance, type LatLng } from "@/lib/geo";
import { applyRanking, rankByDistance, type Ranked } from "@/lib/pharmacy-rank";
import { yandexRouteUrl } from "@/lib/yandex-maps";
import { useSite, type PickerPharmacy } from "../site/SiteProvider";
import { Modal } from "../ui/Dialog";
import { Button } from "../ui/Button";
import { Icon } from "../icons";
import { cn } from "../ui/cn";
import { NearestByAddress, type AddressRanking } from "./NearestByAddress";
import { PharmacyMap, type MapPharmacy } from "./PharmacyMap";

export type PickerMode = "first" | "change" | "stale";

type Ranking = { source: "address" | "geo"; origin: LatLng; rows: Ranked<PickerPharmacy>[]; label?: string; provider?: string };
type Geo = { state: "idle" } | { state: "locating" } | { state: "error"; message: string };

export function PharmacyPicker({ open, mode, pendingId, onClose }: { open: boolean; mode: PickerMode; pendingId: string | null; onClose: () => void }) {
  const { t, locale, pharmacy, pharmacies, pickerConfig, selectPharmacy, orderingEnabled, helpline } = useSite();
  const [tab, setTab] = useState<"list" | "map">("list");
  const [active, setActive] = useState<string | null>(null);
  const [ranking, setRanking] = useState<Ranking | null>(null);
  const [geo, setGeo] = useState<Geo>({ state: "idle" });
  const [prevOpen, setPrevOpen] = useState(open);
  const listRef = useRef<HTMLUListElement>(null);
  const mapBox = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const locating = useRef(false);

  // Every opening starts clean: nothing from the previous search is kept.
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setTab("list");
      setActive(pharmacy?.id ?? null);
      setRanking(null);
      setGeo({ state: "idle" });
    }
  }

  const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const withCoords = pharmacies.filter((p) => p.lat !== null && p.lng !== null);
  const onMap: MapPharmacy[] = withCoords.map((p) => ({ id: p.id, address: p.address, city: p.city, phones: p.phones, lat: p.lat as number, lng: p.lng as number, href: p.href }));
  const rows: Ranked<PickerPharmacy>[] = ranking ? ranking.rows : pharmacies.map((item) => ({ item, km: null }));
  const activePharmacy = pharmacies.find((p) => p.id === active) ?? null;
  const nf = localeTags[locale];

  const scrollCardIntoView = (id: string) => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-pharmacy-id="${CSS.escape(id)}"]`);
    el?.scrollIntoView({ block: "nearest", behavior: reduced() ? "auto" : "smooth" });
  };

  const onAddressRanked = (r: AddressRanking | null) => {
    if (!r) {
      setRanking((prev) => (prev?.source === "address" ? null : prev));
      return;
    }
    const rows = applyRanking(pharmacies, r.results);
    setRanking({ source: "address", origin: r.origin, rows, label: r.label, provider: r.provider });
    if (rows[0]?.km !== null && rows[0]) setActive(rows[0].item.id);
  };

  const locate = () => {
    if (locating.current) return;
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGeo({ state: "error", message: t.pharmacy.geoUnsupported });
      return;
    }
    locating.current = true;
    setGeo({ state: "locating" });
    // The permission prompt appears here, after the press — never on page load.
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        locating.current = false;
        const origin = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        const rows = rankByDistance(pharmacies, origin);
        setRanking({ source: "geo", origin, rows });
        setGeo({ state: "idle" });
        if (rows[0]?.km !== null && rows[0]) setActive(rows[0].item.id);
      },
      (err) => {
        locating.current = false;
        setGeo({ state: "error", message: err.code === err.PERMISSION_DENIED ? t.pharmacy.geoDenied : t.pharmacy.geoFailed });
      },
      { enableHighAccuracy: false, timeout: 12_000, maximumAge: 60_000 },
    );
  };

  const showOnMap = (id: string) => {
    setActive(id);
    setTab("map");
    requestAnimationFrame(() => mapBox.current?.scrollIntoView({ block: "start", behavior: reduced() ? "auto" : "smooth" }));
  };

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const next = e.key === "ArrowLeft" || e.key === "Home" ? "list" : "map";
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  const title = mode === "first" ? t.pharmacy.pickerFirstTitle : mode === "stale" ? t.pharmacy.pickerStaleTitle : t.pharmacy.pickerTitle;
  const description = mode === "first" ? t.pharmacy.pickerFirstHint : mode === "stale" ? t.pharmacy.pickerStaleHint : t.pharmacy.pickerHint;
  const confirmDisabled = !activePharmacy || pendingId !== null;
  const alreadyChosen = !!activePharmacy && pharmacy?.id === activePharmacy.id;
  const showOrigin = ranking?.source === "address" && ranking.provider === "yandex" ? ranking.origin : null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      tall
      title={title}
      description={description}
      closeLabel={t.common.close}
      footer={
        <div className="flex w-full flex-col gap-2">
          <p className="min-w-0 text-sm break-words text-ink-soft empty:hidden" aria-live="polite">
            {activePharmacy ? fmt(t.pharmacy.pickerActive, { address: activePharmacy.address }) : null}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
            <Button variant="outline" wrap onClick={onClose} className="w-full sm:w-auto">
              {mode === "change" ? t.common.close : t.pharmacy.continueWithout}
            </Button>
            <Button
              wrap
              icon={alreadyChosen ? "checkCircle" : "pin"}
              disabled={confirmDisabled || alreadyChosen}
              loading={pendingId !== null && pendingId === active}
              onClick={() => activePharmacy && selectPharmacy(activePharmacy.id)}
              className="w-full sm:w-auto"
            >
              {alreadyChosen ? t.pharmacy.selected : t.pharmacy.selectThis}
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <NearestByAddress
          variant="dialog"
          pharmacies={withCoords.map((p) => ({ id: p.id, address: p.address, city: p.city, phones: p.phones, href: p.href, lat: p.lat as number, lng: p.lng as number }))}
          provider={pickerConfig.provider}
          suggestions={pickerConfig.suggestions}
          missingCoords={pharmacies.length - withCoords.length}
          onRanked={onAddressRanked}
        />

        <div className="flex flex-col gap-1.5">
          <div>
            <Button variant="outline" size="md" icon="pin" onClick={locate} loading={geo.state === "locating"} className="w-full sm:w-auto">
              {geo.state === "locating" ? t.pharmacy.locating : t.pharmacy.locateMe}
            </Button>
          </div>
          <p className="text-xs text-muted">{t.pharmacy.locateMeHint}</p>
          <div aria-live="polite" className="empty:hidden">
            {geo.state === "error" ? <p className="rounded-[var(--radius-md)] bg-warn-50 px-3 py-2 text-sm text-warn-700">{geo.message}</p> : null}
          </div>
        </div>

        <div role="tablist" aria-label={t.pharmacy.tabsLabel} onKeyDown={onTabKey} className="grid grid-cols-2 gap-1 rounded-[var(--radius-lg)] bg-surface p-1">
          {(["list", "map"] as const).map((k) => (
            <button
              key={k}
              ref={(el) => {
                tabRefs.current[k] = el;
              }}
              id={`picker-tab-${k}`}
              role="tab"
              type="button"
              aria-selected={tab === k}
              aria-controls="picker-panel"
              tabIndex={tab === k ? 0 : -1}
              onClick={() => setTab(k)}
              className={cn(
                "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-[var(--radius-md)] px-3 text-sm font-semibold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-brand-600",
                tab === k ? "bg-white text-brand-700 shadow-[var(--shadow-card)]" : "text-ink-soft hover:text-ink",
              )}
            >
              <Icon name={k === "map" ? "pin" : "chevronRight"} size={16} className={k === "list" ? "rotate-90" : undefined} />
              {k === "list" ? t.pharmacy.tabList : t.pharmacy.tabMap}
            </button>
          ))}
        </div>

        <div id="picker-panel" role="tabpanel" aria-labelledby={`picker-tab-${tab}`} className="flex flex-col gap-4">
          {tab === "map" ? (
            <div ref={mapBox} className="scroll-mt-2">
              {onMap.length ? (
                <>
                  <p className="mb-2 text-sm text-ink-soft">{pickerConfig.mapsKey ? t.pharmacy.mapHintInteractive : t.pharmacy.mapHintKeyless}</p>
                  <PharmacyMap
                    pharmacies={onMap}
                    locate={false}
                    compact
                    activeId={active}
                    onActiveChange={(id) => {
                      setActive(id);
                      if (id) requestAnimationFrame(() => scrollCardIntoView(id));
                    }}
                    mapsKey={pickerConfig.mapsKey}
                    origin={showOrigin}
                    originLabel={ranking?.label}
                    selectedId={pharmacy?.id ?? null}
                  />
                </>
              ) : (
                <p className="rounded-[var(--radius-md)] bg-surface px-3 py-2 text-sm text-ink-soft">{t.pharmacy.mapUnavailable}</p>
              )}
            </div>
          ) : null}

          {ranking ? (
            <p className="text-sm text-ink-soft">
              {ranking.source === "address" && ranking.label ? <span className="break-words">{fmt(t.pharmacy.addressFoundAs, { address: ranking.label })} · </span> : null}
              {ranking.source === "address" ? t.pharmacy.rankedFromAddress : t.pharmacy.rankedFromGeo} {t.pharmacy.distanceNote}.
            </p>
          ) : null}

          <ul ref={listRef} aria-label={t.pharmacy.pickerListLabel} className="flex flex-col gap-2">
            {rows.map(({ item: p, km }, i) => {
              const isActive = active === p.id;
              const isChosen = pharmacy?.id === p.id;
              const nearest = !!ranking && i === 0 && km !== null;
              const distance = km !== null ? formatDistance(km, { m: t.pharmacy.meters, km: t.pharmacy.kilometers }, nf) : null;
              const hasCoords = p.lat !== null && p.lng !== null;
              return (
                <li
                  key={p.id}
                  data-pharmacy-id={p.id}
                  data-active={isActive || undefined}
                  className={cn("rounded-[var(--radius-lg)] border p-3.5 transition-colors", isActive ? "border-brand-600 bg-brand-50/70" : "border-line")}
                >
                  <div className="flex items-start gap-3">
                    <Icon name={isChosen ? "checkCircle" : "pin"} size={20} className={cn("mt-0.5 shrink-0", isChosen ? "text-brand-600" : "text-muted")} />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold break-words text-ink" lang={dataLang(locale, p.address)}>
                        {p.address}
                      </p>
                      <p className="mt-0.5 text-sm text-muted">
                        {distance ? <span className="font-semibold text-ink-soft tabular-nums">{fmt(t.pharmacy.distanceStraight, { distance })}</span> : null}
                        {nearest ? <span className="font-semibold text-brand-700">{distance ? " · " : ""}{t.pharmacy.nearestByDistance}</span> : null}
                        {p.open !== null ? `${distance || nearest ? " · " : ""}${p.open ? t.pharmacy.openNow : t.pharmacy.closedNow}` : ""}
                        {isChosen ? ` · ${t.pharmacy.selected}` : ""}
                      </p>
                      {p.phones[0] ? (
                        <a href={telHref(p.phones[0])} className="mt-0.5 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-ink-soft tabular-nums hover:text-brand-700">
                          <Icon name="phone" size={14} />
                          <span className="sr-only">{t.pharmacy.callPhone}: </span>
                          {formatPhone(p.phones[0])}
                        </a>
                      ) : null}
                      {orderingEnabled && !p.acceptsOrders ? <p className="text-sm text-warn-700">{t.pharmacy.notAcceptingOrders}</p> : null}
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2 sm:pl-8">
                    <Button
                      size="md"
                      variant={isChosen ? "secondary" : "primary"}
                      icon={isChosen ? "checkCircle" : undefined}
                      disabled={isChosen || pendingId !== null}
                      loading={pendingId === p.id}
                      aria-label={isChosen ? undefined : fmt(t.pharmacy.selectThisNamed, { address: p.address })}
                      onClick={() => selectPharmacy(p.id)}
                    >
                      {isChosen ? t.pharmacy.selected : t.pharmacy.selectThis}
                    </Button>
                    {hasCoords ? (
                      <>
                        <button
                          type="button"
                          onClick={() => showOnMap(p.id)}
                          aria-label={fmt(t.pharmacy.showOnMapNamed, { address: p.address })}
                          className="inline-flex h-11 items-center gap-1.5 rounded-[var(--radius-md)] px-3 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                        >
                          <Icon name="pin" size={16} />
                          {t.pharmacy.showOnMap}
                        </button>
                        <a
                          href={yandexRouteUrl({ lat: p.lat as number, lng: p.lng as number }, ranking?.origin ?? null)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-11 items-center gap-1.5 rounded-[var(--radius-md)] px-3 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                        >
                          <Icon name="route" size={16} />
                          {t.pharmacy.buildRoute}
                          <span className="sr-only">: {p.address}. {t.pharmacy.routeYandex}</span>
                        </a>
                      </>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <p className="text-sm text-muted">{t.pharmacy.availabilityNote}</p>
        <p className="text-sm text-muted">
          {t.common.helpline}:{" "}
          <a href={telHref(helpline)} className="font-semibold text-brand-700 underline-offset-2 hover:underline">
            {formatPhone(helpline)}
          </a>
        </p>
      </div>
    </Modal>
  );
}
