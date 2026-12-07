import { afterEach, describe, expect, it, vi } from "vitest";
import { canViewOrder, orderViewToken } from "@/server/orders/access";
import { resolveServerSecret } from "@/server/secret";
import { readJsonLimited } from "@/server/request";
import { describeDatabaseUrl, productionChecks } from "@/server/health";
import { logPath } from "@/server/log";

describe("order summary access (success page)", () => {
  it("a self-made cookie such as salamat_order_<number>=1 does not reveal the request", () => {
    // Before the fix the success page only checked that a cookie with this name existed.
    expect(canViewOrder("S-ABCD-EFGH", "1")).toBe(false);
    expect(canViewOrder("S-ABCD-EFGH", undefined)).toBe(false);
    expect(canViewOrder("S-ABCD-EFGH", "")).toBe(false);
  });

  it("only the token issued for this number opens it", () => {
    const token = orderViewToken("S-ABCD-EFGH");
    expect(token).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(canViewOrder("S-ABCD-EFGH", token)).toBe(true);
    expect(canViewOrder("S-ABCD-EFGJ", token)).toBe(false);
  });
});

describe("server secret for IP hashes and tokens", () => {
  it("uses APP_SECRET when it is set", () => {
    expect(resolveServerSecret({ appSecret: "s3cret-value", databaseUrl: "postgresql://u:p@h/db", isProd: true })).toBe("s3cret-value");
  });

  it("never falls back to a value published in the repository in production", () => {
    const a = resolveServerSecret({ appSecret: "", databaseUrl: "postgresql://u:p1@h/db", isProd: true });
    const b = resolveServerSecret({ appSecret: "", databaseUrl: "postgresql://u:p2@h/db", isProd: true });
    expect(a).not.toBe("unset");
    expect(a).not.toBe("dev-only-insecure-secret-change-me");
    expect(a.length).toBeGreaterThanOrEqual(32);
    expect(a).not.toBe(b); // derived from a per-environment secret, not a constant
  });

  it("refuses to run in production with neither APP_SECRET nor a database secret", () => {
    expect(() => resolveServerSecret({ appSecret: "", databaseUrl: "", isProd: true })).toThrow();
  });
});

describe("request body limit", () => {
  const req = (body: string, headers: Record<string, string> = {}) =>
    new Request("http://localhost/api/orders", { method: "POST", body, headers: { "content-type": "application/json", ...headers } });

  it("parses a small JSON body", async () => {
    expect(await readJsonLimited(req('{"a":1}'), 1024)).toEqual({ ok: true, value: { a: 1 } });
  });

  it("rejects an oversized body instead of parsing it", async () => {
    const big = JSON.stringify({ comment: "x".repeat(5000) });
    expect(await readJsonLimited(req(big), 1024)).toEqual({ ok: false, status: 413 });
    expect(await readJsonLimited(req("{}", { "content-length": "999999" }), 1024)).toEqual({ ok: false, status: 413 });
  });

  it("treats broken JSON as an empty value (validation answers 400)", async () => {
    expect(await readJsonLimited(req("{not json"), 1024)).toEqual({ ok: true, value: null });
  });
});

describe("database connection check (no secrets in the result)", () => {
  it("flags the Neon owner role and a missing TLS requirement", () => {
    const d = describeDatabaseUrl("postgresql://neondb_owner:pw@ep-x-pooler.eu-central-1.aws.neon.tech/neondb");
    expect(d).toMatchObject({ user: "neondb_owner", ownerRole: true, tls: "not required in URL", host: "ep-x-pooler.eu-central-1.aws.neon.tech" });
    expect(JSON.stringify(d)).not.toContain("pw");
  });

  it("accepts a restricted role with sslmode=require", () => {
    const d = describeDatabaseUrl("postgresql://salamat_app:pw@ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require");
    expect(d).toMatchObject({ user: "salamat_app", ownerRole: false, tls: "require" });
  });

  it("does not throw on an empty or broken value", () => {
    expect(describeDatabaseUrl("")).toMatchObject({ configured: false });
    expect(describeDatabaseUrl("not a url")).toMatchObject({ configured: false });
  });
});

describe("production checks on the dashboard", () => {
  afterEach(() => vi.unstubAllEnvs());
  const OWNER = "postgresql://neondb_owner:secret-pw@ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=require";
  const APP = "postgresql://salamat_app:secret-pw@ep-x-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require";
  const check = (key: string) => productionChecks().find((c) => c.key === key)!;

  it("finds the migration role the same way as the build command (MIGRATION_DATABASE_URL, then DATABASE_URL_UNPOOLED)", () => {
    vi.stubEnv("DATABASE_URL", APP);
    vi.stubEnv("MIGRATION_DATABASE_URL", "");
    vi.stubEnv("DATABASE_URL_UNPOOLED", OWNER);
    expect(check("db_role").ok).toBe(true);
    expect(check("db_migrate_role")).toMatchObject({ ok: true });
    expect(check("db_migrate_role").detail).toContain("neondb_owner");
    vi.stubEnv("DATABASE_URL_UNPOOLED", "");
    expect(check("db_migrate_role").ok).toBe(false); // migrations would run as salamat_app and fail
  });

  it("flags the owner role at runtime and a URL without sslmode, in Russian and without passwords", () => {
    vi.stubEnv("DATABASE_URL", "postgresql://neondb_owner:secret-pw@ep-x.eu-central-1.aws.neon.tech/neondb");
    vi.stubEnv("DATABASE_URL_UNPOOLED", "");
    vi.stubEnv("MIGRATION_DATABASE_URL", "");
    expect(check("db_role").ok).toBe(false);
    expect(check("db_tls")).toMatchObject({ ok: false });
    expect(check("db_tls").detail).toMatch(/sslmode не указан/);
    expect(JSON.stringify(productionChecks())).not.toContain("secret-pw");
  });
});

describe("logs without personal data", () => {
  it("drops the query string (search terms, addresses) from logged paths", () => {
    expect(logPath("/search?q=%D0%B8%D0%BD%D1%81%D1%83%D0%BB%D0%B8%D0%BD")).toBe("/search");
    expect(logPath("/order/success/S-ABCD-EFGH?x=1")).toBe("/order/success/:id");
    expect(logPath("/admin/orders/clx123abc456def789ghi")).toBe("/admin/orders/:id");
  });
});
