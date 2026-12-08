import { describe, expect, it } from "vitest";
import { Prisma, PrismaClient } from "@prisma/client";
import { CODE128_PATTERNS, code128CSymbols, code128Rects, encodeCode128C } from "@/lib/code128";
import { formatShortCode, normalizeScannerInput, parsePickupInput, PICKUP_BARCODE_LENGTH, SCANNER_TEST_BARCODE } from "@/lib/pickup-code";
import { barcodeLookupHash, derivePickupCodes, pickupCodeState, shortCodeLookupHash } from "@/server/orders/pickup";
import { can, canAccessPharmacy, pharmacyScope, type StaffIdentity } from "@/server/auth/permissions";
import { isDatabaseUnavailable } from "@/server/db-errors";
import { readCode128 } from "../support/read-barcode";

/** The barcode as the page draws it (same rects), rasterised at `px` pixels per module. */
function barcodePng(value: string, px: number, quietZone = 12) {
  const { rects, totalModules } = code128Rects(value, quietZone);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${totalModules * px}" height="${120}" viewBox="0 0 ${totalModules} 100" preserveAspectRatio="none" shape-rendering="crispEdges">
    <rect x="0" y="0" width="${totalModules}" height="100" fill="#fff"/>${rects.map(([x, w]) => `<rect x="${x}" y="0" width="${w}" height="100" fill="#000"/>`).join("")}</svg>`;
  return Buffer.from(svg);
}

describe("Code 128 set C encoder", () => {
  it("has the standard symbol table", () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    for (const [i, p] of CODE128_PATTERNS.entries()) {
      const width = [...p].reduce((a, c) => a + Number(c), 0);
      expect(width, `symbol ${i}`).toBe(i === 106 ? 13 : 11);
    }
    expect(new Set(CODE128_PATTERNS).size).toBe(107);
  });

  it("packs digit pairs and computes the check symbol", () => {
    // Start C (105) + 12·1 + 34·2 + 56·3 = 353 → 353 mod 103 = 44.
    expect(code128CSymbols("123456")).toEqual([105, 12, 34, 56, 44, 106]);
    expect(encodeCode128C("123456").modules).toBe(11 * 5 + 13);
    expect(() => code128CSymbols("12345")).toThrow();
    expect(() => code128CSymbols("12a4")).toThrow();
    expect(() => code128CSymbols("")).toThrow();
  });

  it("adds quiet zones on both sides", () => {
    const { rects, totalModules } = code128Rects("91000000000000000000", 12);
    expect(rects[0][0]).toBe(12);
    const [lastX, lastW] = rects[rects.length - 1];
    expect(totalModules - (lastX + lastW)).toBe(12);
  });

  it("is read back by a real barcode decoder (ZXing) at screen-like sizes", async () => {
    const values = ["91" + "0".repeat(18), "91" + "9".repeat(18), "91482913057716203948", SCANNER_TEST_BARCODE];
    for (const value of values) {
      for (const px of [2, 3]) expect(await readCode128(barcodePng(value, px)), `${value} @ ${px}px`).toEqual([value]);
    }
  });
});

describe("scanner and keyboard input", () => {
  const barcode = "91482913057716203948";

  it("recognises the barcode, with or without an AIM prefix", () => {
    expect(parsePickupInput(barcode)).toEqual({ kind: "barcode", value: barcode });
    expect(parsePickupInput(`]C0${barcode}`)).toEqual({ kind: "barcode", value: barcode });
    expect(parsePickupInput(` ${barcode}\n`)).toEqual({ kind: "barcode", value: barcode });
  });

  it("maps the Kazakh layout's number row back to digits", () => {
    // 9 1 4 8 2 9 1 3 0 … typed on the Kazakh layout: 9 → ұ, 8 → ү, 2 → ә, 3 → і, 0 → қ, 4 → ң, 5 → ғ.
    expect(normalizeScannerInput("ұ1ңүәұ1іқ")).toBe("914829130");
    expect(parsePickupInput("ұ1ңүәұ1іқғ77162қі9ңү")).toEqual({ kind: "barcode", value: "91482913057716203948" });
    expect(parsePickupInput("ңүә ұ1і")).toEqual({ kind: "short", value: "482913" });
  });

  it("accepts the 6-digit code with spaces or dashes", () => {
    expect(parsePickupInput("482 913")).toEqual({ kind: "short", value: "482913" });
    expect(parsePickupInput("482-913")).toEqual({ kind: "short", value: "482913" });
    expect(formatShortCode("482913")).toBe("482 913");
  });

  it("tells product barcodes, order numbers and junk apart", () => {
    expect(parsePickupInput("4601234567893").kind).toBe("product_barcode");
    expect(parsePickupInput("12345670").kind).toBe("product_barcode");
    expect(parsePickupInput("S-7KQ2-M9XA").kind).toBe("order_number");
    expect(parsePickupInput("ы7KQ2M9XA").kind).toBe("order_number");
    expect(parsePickupInput("").kind).toBe("empty");
    expect(parsePickupInput("12345").kind).toBe("invalid");
    // 20 digits that do not start with the pickup prefix are not a pickup barcode.
    expect(parsePickupInput("12".repeat(10)).kind).toBe("invalid");
  });
});

describe("pickup code derivation", () => {
  it("derives a fixed-format barcode and 6-digit code from the seed", () => {
    const a = derivePickupCodes("seed-a");
    expect(a.barcode).toMatch(/^91\d{18}$/);
    expect(a.barcode).toHaveLength(PICKUP_BARCODE_LENGTH);
    expect(a.shortCode).toMatch(/^\d{6}$/);
    expect(derivePickupCodes("seed-a")).toEqual(a);
    expect(derivePickupCodes("seed-b").barcode).not.toBe(a.barcode);
  });

  it("stores only keyed hashes, different for the two codes", () => {
    const { barcode, shortCode } = derivePickupCodes("seed-c");
    const h = barcodeLookupHash(barcode);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain(barcode);
    expect(shortCodeLookupHash(shortCode)).not.toBe(h);
  });

  it("spreads 6-digit codes evenly enough", () => {
    const firsts = new Map<string, number>();
    for (let i = 0; i < 2000; i++) {
      const d = derivePickupCodes(`s${i}`).shortCode[0];
      firsts.set(d, (firsts.get(d) ?? 0) + 1);
    }
    expect(firsts.size).toBe(10);
    for (const n of firsts.values()) expect(n).toBeGreaterThan(130);
  });

  it("knows when a code works", () => {
    const now = new Date("2026-12-08T10:00:00Z");
    expect(pickupCodeState(null, now)).toBe("none");
    expect(pickupCodeState({ expiresAt: new Date("2026-12-09T00:00:00Z"), revokedAt: null }, now)).toBe("active");
    expect(pickupCodeState({ expiresAt: new Date("2026-12-08T10:00:00Z"), revokedAt: null }, now)).toBe("expired");
    expect(pickupCodeState({ expiresAt: new Date("2026-12-09T00:00:00Z"), revokedAt: now }, now)).toBe("revoked");
  });
});

describe("who may issue orders", () => {
  const user = (roles: StaffIdentity["roles"], pharmacyIds: string[] = []): StaffIdentity => ({ id: "u", roles, pharmacyIds });

  it("a cashier issues only in assigned pharmacies and sees no contacts or order lists", () => {
    const cashier = user(["CASHIER"], ["p1"]);
    expect(can(cashier, "orders.issue")).toBe(true);
    expect(canAccessPharmacy(cashier, "orders.issue", "p1")).toBe(true);
    expect(canAccessPharmacy(cashier, "orders.issue", "p2")).toBe(false);
    expect(can(cashier, "orders.contacts")).toBe(false);
    expect(can(cashier, "orders.read")).toBe(false);
    expect(can(cashier, "orders.write")).toBe(false);
  });

  it("a cashier without pharmacies issues nowhere (never 'all')", () => {
    expect(pharmacyScope(user(["CASHIER"]), "orders.issue")).toEqual([]);
  });

  it("operators issue everywhere unless pharmacies are assigned", () => {
    expect(pharmacyScope(user(["OPERATOR"]), "orders.issue")).toBe("all");
    expect(pharmacyScope(user(["OPERATOR"], ["p3"]), "orders.issue")).toEqual(["p3"]);
  });

  it("content and catalogue roles cannot issue", () => {
    expect(can(user(["CONTENT_MANAGER", "CATALOG_MANAGER"]), "orders.issue")).toBe(false);
  });
});

describe("database outage detection", () => {
  it("treats connection failures as 'temporarily unavailable'", async () => {
    const db = new PrismaClient({ datasourceUrl: "postgresql://nobody@127.0.0.1:1/none?connect_timeout=2" });
    const err = await db.$queryRaw`SELECT 1`.catch((e: unknown) => e);
    await db.$disconnect();
    expect(isDatabaseUnavailable(err)).toBe(true);
  });

  it("does not hide ordinary errors", () => {
    expect(isDatabaseUnavailable(new Error("boom"))).toBe(false);
    expect(isDatabaseUnavailable(new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "x" }))).toBe(false);
    expect(isDatabaseUnavailable(new Prisma.PrismaClientKnownRequestError("timeout", { code: "P2024", clientVersion: "x" }))).toBe(true);
  });
});
