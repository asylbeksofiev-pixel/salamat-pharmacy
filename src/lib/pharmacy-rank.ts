// Ordering pharmacies for the picker. Distances are straight lines between coordinates (haversine), so the
// first item is "nearest by distance" — never "fastest by road". Pharmacies without coordinates go last, unranked.
import { distanceKm, type LatLng } from "./geo";

export interface Rankable {
  id: string;
  lat: number | null;
  lng: number | null;
}

export interface Ranked<T> {
  item: T;
  /** Straight-line distance in km, null when it cannot be computed (no coordinates or no origin). */
  km: number | null;
}

export function rankByDistance<T extends Rankable>(items: readonly T[], origin: LatLng | null): Ranked<T>[] {
  const withKm = items.map((item, index) => ({
    item,
    index,
    km: origin && item.lat !== null && item.lng !== null ? distanceKm(origin, { lat: item.lat, lng: item.lng }) : null,
  }));
  if (!origin) return withKm.map(({ item, km }) => ({ item, km }));
  withKm.sort((a, b) => {
    if (a.km === null && b.km === null) return a.index - b.index;
    if (a.km === null) return 1;
    if (b.km === null) return -1;
    return a.km - b.km || a.index - b.index;
  });
  return withKm.map(({ item, km }) => ({ item, km }));
}

/** Applies server-computed distances (id → km) to the list; ids the server did not rank keep their order at the end. */
export function applyRanking<T extends { id: string }>(items: readonly T[], ranked: readonly { id: string; km: number }[]): Ranked<T>[] {
  const km = new Map(ranked.map((r) => [r.id, r.km]));
  const first = ranked.flatMap((r) => items.filter((i) => i.id === r.id).map((item) => ({ item, km: r.km as number | null })));
  const rest = items.filter((i) => !km.has(i.id)).map((item) => ({ item, km: null as number | null }));
  return [...first, ...rest];
}
