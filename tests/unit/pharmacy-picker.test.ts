import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyRanking, rankByDistance } from "@/lib/pharmacy-rank";
import { PHARMACY_PROMPT_KEY, PROMPT_INTERVAL_MS, lastPromptAt, promptDue, rememberPrompt, resetPharmacyPromptMemory } from "@/lib/pharmacy-prompt";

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

describe("hourly pharmacy prompt", () => {
  const store = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
  };
  const T0 = Date.UTC(2026, 11, 8, 9, 0, 0);
  const MIN = 60_000;
  beforeEach(() => resetPharmacyPromptMemory());
  afterEach(() => vi.unstubAllGlobals());

  it("is due on the first visit, not after 10 minutes, again after 61 minutes", () => {
    const ls = store();
    vi.stubGlobal("localStorage", ls);
    vi.stubGlobal("sessionStorage", store());
    expect(lastPromptAt()).toBeNull();
    expect(promptDue(T0)).toBe(true);
    rememberPrompt(T0);
    expect(ls.data.get(PHARMACY_PROMPT_KEY)).toBe(String(T0));
    resetPharmacyPromptMemory(); // a reload: only storage is left
    expect(promptDue(T0 + 10 * MIN)).toBe(false);
    expect(promptDue(T0 + 59 * MIN)).toBe(false);
    expect(promptDue(T0 + PROMPT_INTERVAL_MS)).toBe(true);
    expect(promptDue(T0 + 61 * MIN)).toBe(true);
  });
  it("counts the hour from the latest show or close", () => {
    vi.stubGlobal("localStorage", store());
    vi.stubGlobal("sessionStorage", store());
    rememberPrompt(T0);
    rememberPrompt(T0 + 30 * MIN); // the dialog was closed half an hour later
    expect(promptDue(T0 + 61 * MIN)).toBe(false);
    expect(promptDue(T0 + 91 * MIN)).toBe(true);
  });
  it("ignores broken values and a clock far in the past", () => {
    const ls = store();
    vi.stubGlobal("localStorage", ls);
    vi.stubGlobal("sessionStorage", store());
    ls.setItem(PHARMACY_PROMPT_KEY, "1"); // the flag of the previous version
    expect(promptDue(T0)).toBe(true);
    ls.setItem(PHARMACY_PROMPT_KEY, "not a time");
    expect(promptDue(T0)).toBe(true);
    ls.setItem(PHARMACY_PROMPT_KEY, String(T0 + 5 * PROMPT_INTERVAL_MS));
    expect(promptDue(T0)).toBe(true);
  });
  it("falls back to sessionStorage, then to memory, when localStorage throws", () => {
    const blocked = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    const ss = store();
    vi.stubGlobal("localStorage", blocked);
    vi.stubGlobal("sessionStorage", ss);
    rememberPrompt(T0);
    expect(ss.data.get(PHARMACY_PROMPT_KEY)).toBe(String(T0));
    vi.stubGlobal("sessionStorage", blocked);
    resetPharmacyPromptMemory();
    expect(promptDue(T0 + MIN)).toBe(true);
    expect(() => rememberPrompt(T0)).not.toThrow();
    expect(promptDue(T0 + MIN)).toBe(false); // this page only
  });
  it("works where storage does not exist at all", () => {
    vi.stubGlobal("localStorage", undefined);
    vi.stubGlobal("sessionStorage", undefined);
    expect(promptDue(T0)).toBe(true);
    expect(() => rememberPrompt(T0)).not.toThrow();
    expect(promptDue(T0 + 10 * MIN)).toBe(false);
  });
});
