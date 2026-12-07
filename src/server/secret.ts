// Key for HMACs computed by the server: client IP hashes (rate limits, Order.clientIpHash) and the token that lets the
// browser which sent a request see its summary. Comes from APP_SECRET. A key published in the repository must never
// be used in production: without APP_SECRET, a key is derived from DATABASE_URL (it contains the database password,
// differs per environment and is never sent to the browser) and the admin dashboard warns about it.
import "server-only";
import { createHash } from "node:crypto";
import { env } from "./env";

const DEV_SECRET = "dev-only-insecure-secret-change-me";

export function resolveServerSecret(o: { appSecret: string; databaseUrl: string; isProd: boolean }): string {
  if (o.appSecret) return o.appSecret;
  if (!o.isProd) return DEV_SECRET;
  if (!o.databaseUrl) throw new Error("APP_SECRET is not configured");
  return createHash("sha256").update(`salamat-server-secret:v1:${o.databaseUrl}`).digest("hex");
}

let cached: string | null = null;

export function serverSecret(): string {
  if (cached) return cached;
  cached = resolveServerSecret({ appSecret: env.appSecret, databaseUrl: process.env.DATABASE_URL ?? "", isProd: env.isProd });
  if (env.isProd && !process.env.APP_SECRET) {
    console.warn(JSON.stringify({ event: "config_warning", detail: "APP_SECRET is not set; using a key derived from DATABASE_URL" }));
  }
  return cached;
}
