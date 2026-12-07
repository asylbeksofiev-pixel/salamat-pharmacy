import "server-only";
import { createHmac } from "node:crypto";
import { headers } from "next/headers";
import { serverSecret } from "./secret";

export function clientIpFrom(h: Headers): string {
  const fwd = h.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return h.get("x-real-ip")?.trim() || "unknown";
}

/** Non-reversible hash of the client IP: enough for rate limiting, not personal data in logs. */
export function hashIdentifier(value: string): string {
  return createHmac("sha256", serverSecret()).update(value).digest("hex").slice(0, 32);
}

export async function currentClientHash(): Promise<string> {
  const h = await headers();
  return hashIdentifier(clientIpFrom(h));
}

/** Same-origin check for state-changing route handlers (in addition to SameSite cookies). */
export function isSameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return req.headers.get("sec-fetch-site") !== "cross-site";
  try {
    const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export type JsonBody = { ok: true; value: unknown } | { ok: false; status: 413 };

/**
 * Reads a JSON body of at most maxBytes without buffering anything larger (public forms are a few kilobytes).
 * Broken JSON gives `value: null`, so schema validation answers 400 as before.
 */
export async function readJsonLimited(req: Request, maxBytes: number): Promise<JsonBody> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) return { ok: false, status: 413 };
  const reader = req.body?.getReader();
  if (!reader) return { ok: true, value: null };
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return { ok: false, status: 413 };
    }
    chunks.push(value);
  }
  try {
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString("utf8")) };
  } catch {
    return { ok: true, value: null };
  }
}
