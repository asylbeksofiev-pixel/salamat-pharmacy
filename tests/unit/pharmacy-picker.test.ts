import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyRanking, rankByDistance } from "@/lib/pharmacy-rank";
import { PHARMACY_PROMPT_KEY, pharmacyPromptSeen, rememberPharmacyPromptSeen, resetPharmacyPromptMemory } from "@/lib/pharmacy-prompt";

const a = { id: "a", lat: 51.0920359, lng: 71.4265061 };
const b = { id: "b", lat: 51.1542051, lng: 71.4852862 };
const c = { id: "c", lat: null, lng: null };

describe("pharmacy ranking", () => {
  it("orders by straight-line distance and keeps pharmacies without coordinates last", () => {
    const rows = rankByDistance([c, a, b], { lat: 51.15, lng: 71.48 });
    expect(rows.map((r) => r.item.id)).toEqual(["b", "a", "c"]);
    expect(rows[0].km).toBeLessThan(1);
    expect(rows[2].km).toBeNull();
  });
  it("keeps the original order without an origin", () => {
    expect(rankByDistance([c, a, b], null).map((r) => r.item.id)).toEqual(["c", "a", "b"]);
    expect(rankByDistance([a, b], null).every((r) => r.km === null)).toBe(true);
  });
  it("applies server distances and ignores ids that are not in the list", () => {
    const rows = applyRanking([a, b, c], [{ id: "ghost", km: 0.1 }, { id: "b", km: 0.4 }, { id: "a", km: 2.6 }]);
    expect(rows.map((r) => [r.item.id, r.km])).toEqual([["b", 0.4], ["a", 2.6], ["c", null]]);
  });
});

describe("first-visit prompt flag", () => {
  const store = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
  };
  beforeEach(() => resetPharmacyPromptMemory());
  afterEach(() => vi.unstubAllGlobals());

  it("is remembered in localStorage", () => {
    const ls = store();
    vi.stubGlobal("localStorage", ls);
    vi.stubGlobal("sessionStorage", store());
    expect(pharmacyPromptSeen()).toBe(false);
    rememberPharmacyPromptSeen();
    expect(ls.data.get(PHARMACY_PROMPT_KEY)).toBe("1");
    resetPharmacyPromptMemory();
    expect(pharmacyPromptSeen()).toBe(true);
  });
  it("falls back to sessionStorage, then to memory, when localStorage throws", () => {
    const blocked = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    const ss = store();
    vi.stubGlobal("localStorage", blocked);
    vi.stubGlobal("sessionStorage", ss);
    rememberPharmacyPromptSeen();
    expect(ss.data.get(PHARMACY_PROMPT_KEY)).toBe("1");
    vi.stubGlobal("sessionStorage", blocked);
    resetPharmacyPromptMemory();
    expect(pharmacyPromptSeen()).toBe(false);
    expect(() => rememberPharmacyPromptSeen()).not.toThrow();
    expect(pharmacyPromptSeen()).toBe(true); // this page session only
  });
  it("works where storage does not exist at all", () => {
    vi.stubGlobal("localStorage", undefined);
    vi.stubGlobal("sessionStorage", undefined);
    expect(pharmacyPromptSeen()).toBe(false);
    expect(() => rememberPharmacyPromptSeen()).not.toThrow();
  });
});
