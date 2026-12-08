"use client";
// Interactive map of pharmacies on the Yandex JavaScript API v3. Used only when the owner configured
// YANDEX_MAPS_API_KEY and only after the visitor pressed "Show map" (the script is not requested before that).
// Markers are real buttons (keyboard and screen reader friendly); pressing one reports the pharmacy id, and the
// highlighted pharmacy is drawn larger. Without a key, or if the script cannot be loaded, the caller falls back to
// the keyless iframe widget and the list.
import { useEffect, useRef, useState } from "react";
import type { LatLng } from "@/lib/geo";

export interface JsMapPoint extends LatLng {
  id: string;
  address: string;
}

interface Ymaps3Map {
  addChild(child: unknown): void;
  removeChild(child: unknown): void;
  update(props: { location: unknown }): void;
  destroy(): void;
}
interface Ymaps3 {
  ready: Promise<void>;
  YMap: new (el: HTMLElement, props: { location: unknown }) => Ymaps3Map;
  YMapDefaultSchemeLayer: new (props: Record<string, unknown>) => unknown;
  YMapDefaultFeaturesLayer: new (props: Record<string, unknown>) => unknown;
  YMapMarker: new (props: { coordinates: [number, number] }, element: HTMLElement) => unknown;
}
declare global {
  interface Window {
    ymaps3?: Ymaps3;
  }
}

const LANG = { ru: "ru_RU", kk: "kk_KZ", en: "en_US" } as const;
const LOAD_TIMEOUT_MS = 12_000;
let loading: Promise<Ymaps3> | null = null;

function loadYmaps3(key: string, locale: keyof typeof LANG): Promise<Ymaps3> {
  if (window.ymaps3) return window.ymaps3.ready.then(() => window.ymaps3!);
  loading ??= new Promise<Ymaps3>((resolve, reject) => {
    const script = document.createElement("script");
    const timer = window.setTimeout(() => fail(new Error("timeout")), LOAD_TIMEOUT_MS);
    const fail = (e: Error) => {
      window.clearTimeout(timer);
      script.remove();
      loading = null;
      reject(e);
    };
    script.src = `https://api-maps.yandex.ru/v3/?apikey=${encodeURIComponent(key)}&lang=${LANG[locale]}`;
    script.async = true;
    script.onerror = () => fail(new Error("script"));
    script.onload = () => {
      const api = window.ymaps3;
      if (!api) return fail(new Error("missing"));
      api.ready.then(() => {
        window.clearTimeout(timer);
        resolve(api);
      }, fail);
    };
    document.head.appendChild(script);
  });
  return loading;
}

function markPin(pin: HTMLButtonElement, active: boolean) {
  pin.setAttribute("data-active", active ? "true" : "false");
  pin.setAttribute("aria-pressed", String(active));
}

/** Centres on the highlighted pharmacy (no animation for visitors who asked for reduced motion), or frames them all. */
function frameMap(map: Ymaps3Map, points: readonly JsMapPoint[], id: string | null) {
  const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 300;
  const p = points.find((x) => x.id === id);
  if (p) map.update({ location: { center: [p.lng, p.lat], zoom: 15, duration } });
  else if (points.length > 1) map.update({ location: { bounds: bounds(points), duration } });
  else if (points.length === 1) map.update({ location: { center: [points[0].lng, points[0].lat], zoom: 15, duration } });
}

function bounds(points: readonly LatLng[]) {
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const padLat = Math.max(0.004, (Math.max(...lats) - Math.min(...lats)) * 0.08);
  const padLng = Math.max(0.006, (Math.max(...lngs) - Math.min(...lngs)) * 0.08);
  return [
    [Math.min(...lngs) - padLng, Math.min(...lats) - padLat],
    [Math.max(...lngs) + padLng, Math.max(...lats) + padLat],
  ];
}

export function YandexJsMap({
  apiKey,
  locale,
  points,
  activeId,
  origin,
  originLabel,
  onSelect,
  onReady,
  onFailed,
  className,
}: {
  apiKey: string;
  locale: keyof typeof LANG;
  points: readonly JsMapPoint[];
  activeId: string | null;
  /** Searched address (only drawn when the visitor asked for it to be shown on the map). */
  origin?: LatLng | null;
  originLabel?: string;
  onSelect: (id: string) => void;
  onReady: () => void;
  onFailed: () => void;
  className?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [pinMap] = useState(() => new Map<string, HTMLButtonElement>());
  const [mapReady, setMapReady] = useState(false);
  const mapRef = useRef<Ymaps3Map | null>(null);
  const apiRef = useRef<Ymaps3 | null>(null);
  const originPin = useRef<unknown>(null);
  // Latest props for the callbacks of the map (updated after every render, read only from events and effects).
  const latest = useRef({ onSelect, onReady, onFailed, points, activeId });
  useEffect(() => {
    latest.current = { onSelect, onReady, onFailed, points, activeId };
  });

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    const el = host.current;
    if (!el) return;
    loadYmaps3(apiKey, locale).then(
      (api) => {
        if (cancelled || !host.current) return;
        apiRef.current = api;
        const first = latest.current.points[0];
        const map = new api.YMap(host.current, { location: { center: first ? [first.lng, first.lat] : [71.43, 51.128], zoom: 11 } });
        map.addChild(new api.YMapDefaultSchemeLayer({}));
        map.addChild(new api.YMapDefaultFeaturesLayer({}));
        for (const p of latest.current.points) {
          const pin = document.createElement("button");
          pin.type = "button";
          pin.className = "sal-pin";
          pin.setAttribute("aria-label", p.address);
          pin.addEventListener("click", () => latest.current.onSelect(p.id));
          pinMap.set(p.id, pin);
          markPin(pin, p.id === latest.current.activeId);
          map.addChild(new api.YMapMarker({ coordinates: [p.lng, p.lat] }, pin));
        }
        mapRef.current = map;
        frameMap(map, latest.current.points, latest.current.activeId);
        setMapReady(true);
        latest.current.onReady();
      },
      () => {
        if (!cancelled) latest.current.onFailed();
      },
    );
    return () => {
      cancelled = true;
      mapRef.current?.destroy();
      mapRef.current = null;
      pinMap.clear();
      originPin.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the map is created once per key and language
  }, [apiKey, locale]);

  // Highlight and centre the active pharmacy.
  useEffect(() => {
    for (const [id, pin] of pinMap) markPin(pin, id === activeId);
    if (mapRef.current) frameMap(mapRef.current, latest.current.points, activeId);
  }, [activeId, pinMap]);

  // The searched address.
  useEffect(() => {
    const api = apiRef.current;
    const map = mapRef.current;
    if (!api || !map) return;
    if (originPin.current) {
      map.removeChild(originPin.current);
      originPin.current = null;
    }
    if (origin) {
      const el = document.createElement("div");
      el.className = "sal-pin-origin";
      el.setAttribute("role", "img");
      el.setAttribute("aria-label", originLabel ?? "");
      originPin.current = new api.YMapMarker({ coordinates: [origin.lng, origin.lat] }, el);
      map.addChild(originPin.current);
    }
  }, [origin, originLabel, mapReady]);

  return <div ref={host} className={className} data-testid="yandex-js-map" />;
}
