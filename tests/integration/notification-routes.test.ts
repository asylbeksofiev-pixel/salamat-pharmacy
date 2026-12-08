import { afterEach, describe, expect, it, vi } from "vitest";
import { setProviderForTests } from "@/server/notifications/registry";
import type { OrderNotificationProvider } from "@/server/notifications/provider";
import { GET as cron } from "@/app/api/cron/notifications/route";
import { POST as webhook } from "@/app/api/webhooks/whatsapp/route";

afterEach(() => {
  setProviderForTests(undefined);
  vi.unstubAllEnvs();
});

describe("cron and webhook endpoints", () => {
  it("cron refuses requests without the secret", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret-value");
    expect((await cron(new Request("http://x/api/cron/notifications"))).status).toBe(403);
    expect((await cron(new Request("http://x/api/cron/notifications", { headers: { authorization: "Bearer wrong-value" } }))).status).toBe(403);
    expect((await cron(new Request("http://x/api/cron/notifications", { headers: { authorization: "Bearer s3cret-value" } }))).status).toBe(200);
  });
  it("cron is closed when no secret is configured", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await cron(new Request("http://x/api/cron/notifications", { headers: { authorization: "Bearer undefined" } }))).status).toBe(403);
  });
  it("webhook is disabled unless the provider verifies and parses it", async () => {
    setProviderForTests(null);
    expect((await webhook(new Request("http://x/api/webhooks/whatsapp", { method: "POST", body: "{}" }))).status).toBe(404);
  });
  it("webhook changes nothing when the signature check fails, and applies receipts when it passes", async () => {
    const base = { name: "fake", simulated: false, isConfigured: () => true, send: async () => ({ ok: true as const }) };
    const bad: OrderNotificationProvider = { ...base, parseWebhook: async () => null };
    setProviderForTests(bad);
    expect((await webhook(new Request("http://x/api/webhooks/whatsapp", { method: "POST", body: "{}" }))).status).toBe(403);
    const good: OrderNotificationProvider = { ...base, parseWebhook: async () => [{ providerMessageId: "nope", status: "delivered" }] };
    setProviderForTests(good);
    expect((await webhook(new Request("http://x/api/webhooks/whatsapp", { method: "POST", body: "{}" }))).status).toBe(200);
  });
});
