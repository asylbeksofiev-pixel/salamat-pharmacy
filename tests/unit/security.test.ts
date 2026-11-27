import { describe, expect, it } from "vitest";
import { safeLocalPath } from "@/lib/safe-path";
import { sessionRevocationWhere } from "@/server/auth/session-revocation";
import robots from "@/app/robots";
import { PRIVATE_PATHS } from "@/lib/private-paths";
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from "@/server/auth/password";

describe("safeLocalPath (redirect targets after a form POST)", () => {
  it("keeps same-site paths with their query", () => {
    expect(safeLocalPath("/pharmacies", "/")).toBe("/pharmacies");
    expect(safeLocalPath("/kk/catalog/item/12?sku=a&b=1", "/")).toBe("/kk/catalog/item/12?sku=a&b=1");
  });

  it("rejects anything that a browser could resolve to another host", () => {
    for (const bad of [
      "//evil.example/x",
      "/\\evil.example/x",
      "\\\\evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "https://evil.example/",
      "javascript:alert(1)",
      "pharmacies",
      "",
    ]) {
      expect(safeLocalPath(bad, "/pharmacies"), JSON.stringify(bad)).toBe("/pharmacies");
    }
  });

  it("limits the length", () => {
    expect(safeLocalPath(`/${"a".repeat(600)}`, "/")).toBe("/");
  });
});

describe("sessionRevocationWhere (staff role, status or password change)", () => {
  it("ends every session of another staff member", () => {
    expect(sessionRevocationWhere("target", "actor", "hash")).toEqual({ adminUserId: "target" });
  });

  it("ends the actor's other sessions but keeps the current one when they edit themselves", () => {
    expect(sessionRevocationWhere("me", "me", "hash")).toEqual({ adminUserId: "me", NOT: { tokenHash: "hash" } });
  });

  it("ends all own sessions if the current one is unknown", () => {
    expect(sessionRevocationWhere("me", "me", null)).toEqual({ adminUserId: "me" });
  });
});

describe("login timing hash", () => {
  it("has the same parameters and key length as real hashes and matches nothing", async () => {
    const real = (await hashPassword("Correct-horse-1")).split("$");
    const dummy = DUMMY_PASSWORD_HASH.split("$");
    expect(dummy.slice(0, 4)).toEqual(real.slice(0, 4));
    expect(Buffer.from(dummy[5], "base64").length).toBe(Buffer.from(real[5], "base64").length);
    expect(await verifyPassword("Correct-horse-1", DUMMY_PASSWORD_HASH)).toBe(false);
    expect(await verifyPassword("", DUMMY_PASSWORD_HASH)).toBe(false);
  });
});

describe("robots.txt", () => {
  it("keeps private pages of every language out of search engines", () => {
    for (const p of ["/admin", "/api/", "/cart", "/kk/cart", "/en/cart", "/en/checkout", "/en/order/", "/en/favorites", "/en/search", "/kk/search"]) {
      expect(PRIVATE_PATHS).toContain(p);
    }
  });

  it("disallows everything while indexing is off (test env)", () => {
    const rules = robots().rules;
    expect((Array.isArray(rules) ? rules[0] : rules).disallow).toBe("/");
  });
});
