"use client";
// The one pharmacy chooser of the site: it opens by itself (see SiteProvider and lib/pharmacy-prompt), from the
// header chip, from "choose a pharmacy" buttons on product pages and in the cart (all go through
// useSite().openPharmacyPicker). Choosing always goes through useSite().selectPharmacy (cookie + cart warning +
// refresh), so the chosen branch reaches the header and the order.
//
// Two ways to choose, switched by a segmented control:
//   * "Choose a pharmacy": every branch with its short address; the same branches on a map on request. Works without
//     any map or address service.
//   * "By my address": one address field (NearestByAddress, dialog variant → /api/pharmacy/nearest) and the nearest
//     branches by straight-line distance. The visitor marks one, then confirms. The typed address lives only in this
//     dialog's state: it is not stored, not used as a delivery address, not put into URLs and not sent anywhere except
//     the geocoder.
// The marked branch is confirmed with the one main button, "Choose this pharmacy". Details (distances are straight
// lines, nearest does not mean "has the product", where the address goes, the helpline) sit in a small info popover.
//
// "current" is the short card shown automatically when a pharmacy is already chosen: "Your pharmacy: …" with
// "Continue" and "Change pharmacy". It never resets the choice.
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { fmt, dataLang, localeTags } from "@/lib/i18n/config";
import { formatPhone, telHref } from "@/lib/format";
import { formatDistance } from "@/lib/geo";
import { applyRanking, type Ranked } from "@/lib/pharmacy-rank";
import { useSite, type PickerPharmacy } from "../site/SiteProvider";
import { Modal } from "../ui/Dialog";
import { Button } from "../ui/Button";
import { Icon } from "../icons";
import { cn } from "../ui/cn";
import { NearestByAddress, type AddressRanking } from "./NearestByAddress";
import { PharmacyMap, type MapPharmacy } from "./PharmacyMap";

export type PickerMode = "first" | "change" | "stale" | "current";

type Way = "branches" | "address";

/** Nearest branches shown for an address. */
const NEAREST_SHOWN = 5;

export function PharmacyPicker({
  open,
  mode,
  pendingId,
  onClose,
  onChangeMode,
}: {
  open: boolean;
  mode: PickerMode;
  pendingId: string | null;
  onClose: () => void;
  onChangeMode: (mode: PickerMode) => void;
}) {
  const { t, locale, pharmacy } = useSite();
  // "Your pharmacy" needs a pharmacy; if it disappeared meanwhile, the normal picker is shown.
  if (mode === "current" && pharmacy) {
    return (
      <Modal
        open={open}
        onClose={onClose}
        title={t.pharmacy.currentTitle}
        closeLabel={t.common.close}
        footer={
          <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
            <Button variant="outline" wrap className="press w-full" onClick={() => onChangeMode("change")}>
              {t.pharmacy.changePharmacy}
            </Button>
            {/* Focused on opening: Enter keeps the pharmacy, no focus ring lands on the close button. */}
            <Button wrap className="press w-full" onClick={onClose} data-autofocus="">
              {t.pharmacy.continue}
            </Button>
          </div>
        }
      >
        <p className="flex items-start gap-2.5 text-ink">
          <Icon name="checkCircle" size={22} className="mt-0.5 shrink-0 text-brand-600" />
          <span className="min-w-0 break-words">
            {t.pharmacy.currentLead}: <strong className="font-semibold" lang={dataLang(locale, pharmacy.address)}>{pharmacy.address}</strong>
          </span>
        </p>
      </Modal>
    );
  }
  return <FullPicker open={open} mode={mode === "current" ? "first" : mode} pendingId={pendingId} onClose={onClose} />;
}

function FullPicker({ open, mode, pendingId, onClose }: { open: boolean; mode: Exclude<PickerMode, "current">; pendingId: string | null; onClose: () => void }) {
  const { t, locale, pharmacy, pharmacies, pickerConfig, selectPharmacy, orderingEnabled, helpline } = useSite();
  const [way, setWay] = useState<Way>("branches");
  const [showMap, setShowMap] = useState(false);
  const [active, setActive] = useState<string | null>(() => pharmacy?.id ?? null);
  const [nearest, setNearest] = useState<Ranked<PickerPharmacy>[] | null>(null);
  // Where the address was found (drawn on the Yandex map when the Yandex geocoder found it, as its terms ask).
  const [found, setFound] = useState<{ origin: { lat: number; lng: number }; label: string; yandex: boolean } | null>(null);
  const [info, setInfo] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);
  const listRef = useRef<HTMLUListElement>(null);
  const tabRefs = useRef<Record<Way, HTMLButtonElement | null>>({ branches: null, address: null });
  const infoBtn = useRef<HTMLButtonElement>(null);
  const uid = useId();
  const panelId = `${uid}-panel`;
  const infoId = `${uid}-info`;

  // Every opening starts clean: nothing from the previous search is kept.
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setWay("branches");
      setShowMap(false);
      setActive(pharmacy?.id ?? null);
      setNearest(null);
      setFound(null);
      setInfo(false);
    }
  }

  const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const withCoords = pharmacies.filter((p) => p.lat !== null && p.lng !== null);
  const onMap: MapPharmacy[] = withCoords.map((p) => ({ id: p.id, address: p.address, city: p.city, phones: p.phones, lat: p.lat as number, lng: p.lng as number, href: p.href }));
  const nf = localeTags[locale];

  // In "by address" only a branch from the shown results can be confirmed.
  const shown: Ranked<PickerPharmacy>[] = way === "address" ? (nearest ?? []).slice(0, NEAREST_SHOWN) : pharmacies.map((item) => ({ item, km: null }));
  const candidateId = shown.some((r) => r.item.id === active) ? active : null;
  const candidate = pharmacies.find((p) => p.id === candidateId) ?? null;
  const alreadyChosen = !!candidate && pharmacy?.id === candidate.id;

  const scrollCardIntoView = (id: string) => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-pharmacy-id="${CSS.escape(id)}"]`);
    el?.scrollIntoView({ block: "nearest", behavior: reduced() ? "auto" : "smooth" });
  };

  const onAddressRanked = (r: AddressRanking | null) => {
    if (!r) {
      setNearest(null);
      setFound(null);
      return;
    }
    setFound({ origin: r.origin, label: r.label, yandex: r.provider === "yandex" });
    // Only ranked branches (with coordinates) are listed: an unranked one is not "near".
    setNearest(applyRanking(pharmacies, r.results).filter((row) => row.km !== null));
  };

  const switchWay = (next: Way) => {
    setWay(next);
    setShowMap(false);
    setInfo(false);
  };

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const next: Way = e.key === "Home" ? "branches" : e.key === "End" ? "address" : way === "branches" ? "address" : "branches";
    switchWay(next);
    tabRefs.current[next]?.focus();
  };

  // Escape closes the info popover first, then (a second press) the dialog.
  const onInfoKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape" && info) {
      e.preventDefault();
      e.stopPropagation();
      setInfo(false);
      infoBtn.current?.focus();
    }
  };

  const title = mode === "stale" ? t.pharmacy.pickerStaleTitle : t.pharmacy.pickerTitle;
  const subtitle = mode === "stale" ? t.pharmacy.pickerStaleHint : t.pharmacy.pickerHint;
  const service = pickerConfig.provider === "yandex" ? t.pharmacy.serviceYandex : t.pharmacy.serviceOsm;

  const infoButton = (
    <button
      ref={infoBtn}
      type="button"
      aria-expanded={info}
      aria-controls={infoId}
      aria-label={t.pharmacy.moreInfo}
      onClick={() => setInfo((v) => !v)}
      onKeyDown={onInfoKey}
      className="press grid size-8 shrink-0 place-items-center rounded-full text-muted hover:bg-surface hover:text-brand-700 focus-visible:outline-3 focus-visible:outline-offset-1 focus-visible:outline-brand-600 aria-expanded:bg-surface aria-expanded:text-brand-700"
    >
      <Icon name="info" size={17} />
    </button>
  );

  const description = (
    <>
      <p>{subtitle}</p>
      <div id={infoId} hidden={!info} onKeyDown={onInfoKey} className="anim-pop mt-2 rounded-[var(--radius-md)] bg-surface px-3 py-2.5 text-[0.8rem] leading-snug text-ink-soft">
        <p>{t.pharmacy.availabilityNote}</p>
        <p className="mt-1">{t.pharmacy.distanceInfo}</p>
        <p className="mt-1">{fmt(t.pharmacy.addressPrivacy, { service })}</p>
        <p className="mt-1">
          {t.common.helpline}:{" "}
          <a href={telHref(helpline)} className="font-semibold text-brand-700 underline-offset-2 hover:underline">
            {formatPhone(helpline)}
          </a>
        </p>
      </div>
    </>
  );

  const nearestOnMap = onMap.filter((m) => shown.some((r) => r.item.id === m.id) && way === "address");

  const mapToggle = (
    <div className="flex justify-end">
      <button
        type="button"
        aria-pressed={showMap}
        onClick={() => setShowMap((v) => !v)}
        className="press -my-1 inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
      >
        <Icon name={showMap ? "close" : "pin"} size={16} />
        {showMap ? t.pharmacy.hideMap : t.pharmacy.tabMap}
      </button>
    </div>
  );

  const mapBlock = (items: MapPharmacy[], from: { origin: { lat: number; lng: number }; label: string } | null) => (
    <div className="sal-picker-panel">
      <PharmacyMap
        pharmacies={items}
        locate={false}
        compact
        activeId={active}
        onActiveChange={(id) => {
          setActive(id);
          if (id) requestAnimationFrame(() => scrollCardIntoView(id));
        }}
        mapsKey={pickerConfig.mapsKey}
        origin={from?.origin ?? null}
        originLabel={from?.label}
        selectedId={pharmacy?.id ?? null}
      />
    </div>
  );

  const card = ({ item: p, km }: Ranked<PickerPharmacy>, i: number) => {
    const isActive = active === p.id;
    const isChosen = pharmacy?.id === p.id;
    const distance = km !== null ? formatDistance(km, { m: t.pharmacy.meters, km: t.pharmacy.kilometers }, nf) : null;
    const meta = [
      distance ? fmt(t.pharmacy.distanceStraight, { distance }) : null,
      way === "address" && i === 0 && distance ? t.pharmacy.nearestByDistance : null,
      way === "branches" && p.city ? p.city : null,
      p.open !== null ? (p.open ? t.pharmacy.openNow : t.pharmacy.closedNow) : null,
      isChosen ? t.pharmacy.selected : null,
    ].filter(Boolean);
    return (
      <li key={p.id} data-pharmacy-id={p.id} data-active={isActive || undefined}>
        <button
          type="button"
          aria-pressed={isActive}
          onClick={() => {
            setActive(p.id);
          }}
          className={cn(
            "press flex w-full items-start gap-3 rounded-[var(--radius-lg)] border px-3.5 py-3 text-left focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-brand-600",
            isActive ? "border-brand-600 bg-brand-50/70 shadow-[0_0_0_1px_var(--color-brand-600)]" : "border-line hover:border-line-strong hover:bg-surface/60",
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-2 transition-colors duration-200",
              isActive ? "border-brand-600 bg-brand-600 text-white" : "border-line-strong",
            )}
          >
            {isActive ? <Icon name="check" size={12} /> : null}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold break-words text-ink" lang={dataLang(locale, p.address)}>
              {p.address}
            </span>
            {meta.length ? (
              <span className="mt-0.5 block text-sm text-muted">
                {meta.map((m, j) => (
                  <span key={j} className={cn(m === t.pharmacy.nearestByDistance && "font-semibold text-brand-700", j === 0 && distance && "tabular-nums")}>
                    {j ? " · " : ""}
                    {m}
                  </span>
                ))}
              </span>
            ) : null}
            {orderingEnabled && !p.acceptsOrders ? <span className="mt-0.5 block text-sm text-warn-700">{t.pharmacy.notAcceptingOrders}</span> : null}
          </span>
        </button>
      </li>
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      tall
      title={title}
      titleAside={infoButton}
      description={description}
      closeLabel={t.common.close}
      footer={
        <div className="flex w-full flex-col gap-2">
          <p className="min-h-5 truncate text-sm text-ink-soft" aria-live="polite">
            {candidate ? fmt(t.pharmacy.pickerActive, { address: candidate.address }) : way === "address" && !nearest?.length ? t.pharmacy.pickerEnterAddress : t.pharmacy.pickerNoneMarked}
          </p>
          <Button
            wrap
            size="lg"
            icon={alreadyChosen ? "checkCircle" : undefined}
            disabled={!candidate || alreadyChosen || pendingId !== null}
            loading={pendingId !== null && pendingId === candidateId}
            onClick={() => candidate && selectPharmacy(candidate.id)}
            className="press w-full"
          >
            {alreadyChosen ? t.pharmacy.selected : t.pharmacy.selectThis}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <div role="tablist" aria-label={t.pharmacy.tabsLabel} onKeyDown={onTabKey} className="relative grid grid-cols-2 rounded-full bg-surface p-1">
          <span
            aria-hidden="true"
            className="absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-full bg-white shadow-[var(--shadow-card)] transition-transform duration-300 ease-[var(--ease-out-soft)]"
            style={{ transform: way === "address" ? "translateX(100%)" : "translateX(0)" }}
          />
          {(["branches", "address"] as const).map((k) => (
            <button
              key={k}
              ref={(el) => {
                tabRefs.current[k] = el;
              }}
              id={`${uid}-tab-${k}`}
              role="tab"
              type="button"
              aria-selected={way === k}
              aria-controls={panelId}
              tabIndex={way === k ? 0 : -1}
              onClick={() => switchWay(k)}
              className={cn(
                "press relative z-10 inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full px-2 text-[0.8125rem] font-semibold whitespace-nowrap transition-colors sm:px-3 sm:text-sm duration-200 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-brand-600",
                way === k ? "text-brand-700" : "text-ink-soft hover:text-ink",
              )}
            >
              <Icon name={k === "address" ? "search" : "pin"} size={16} className="hidden min-[400px]:block" />
              {k === "branches" ? t.pharmacy.wayBranches : t.pharmacy.wayAddress}
            </button>
          ))}
        </div>

        <div key={way} id={panelId} role="tabpanel" aria-labelledby={`${uid}-tab-${way}`} className="sal-picker-panel flex flex-col gap-3">
          {way === "branches" ? (
            <>
              {onMap.length ? mapToggle : null}
              {showMap && onMap.length ? mapBlock(onMap, null) : null}
              <ul ref={listRef} aria-label={t.pharmacy.pickerListLabel} className="flex flex-col gap-2">
                {shown.map(card)}
              </ul>
            </>
          ) : (
            <>
              <NearestByAddress
                variant="dialog"
                pharmacies={withCoords.map((p) => ({ id: p.id, address: p.address, city: p.city, phones: p.phones, href: p.href, lat: p.lat as number, lng: p.lng as number }))}
                provider={pickerConfig.provider}
                suggestions={pickerConfig.suggestions}
                missingCoords={pharmacies.length - withCoords.length}
                onRanked={onAddressRanked}
              />
              {nearest && nearest.length ? (
                <>
                  {nearestOnMap.length > 0 && found?.yandex && pickerConfig.mapsKey ? mapToggle : null}
                  {showMap && nearestOnMap.length > 0 && found?.yandex && pickerConfig.mapsKey ? mapBlock(nearestOnMap, found) : null}
                  <ul ref={listRef} aria-label={t.pharmacy.nearestListLabel} className="sal-picker-panel flex flex-col gap-2">
                    {shown.map(card)}
                  </ul>
                </>
              ) : null}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
