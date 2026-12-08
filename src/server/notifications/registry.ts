import "server-only";
import { env } from "../env";
import type { OrderNotificationProvider } from "./provider";
import { mockProvider } from "./providers/mock";
import { existingBotProvider } from "./providers/existing-bot";

const PROVIDERS: Record<string, OrderNotificationProvider> = {
  mock: mockProvider,
  "existing-bot": existingBotProvider,
};

let override: OrderNotificationProvider | null | undefined;
/** Tests only: replace the provider (null = notifications off); undefined restores the env-selected one. */
export function setProviderForTests(p: OrderNotificationProvider | null | undefined): void {
  override = p;
}

/** The provider chosen by WHATSAPP_PROVIDER, or null when notices are off or the chosen provider is not usable yet. */
export function activeProvider(): OrderNotificationProvider | null {
  if (override !== undefined) return override;
  const p = PROVIDERS[env.whatsapp.provider];
  return p && p.isConfigured() ? p : null;
}

/** For the admin panel: what is selected and whether it works. */
export function providerStatus(): { selected: string; active: boolean; simulated: boolean } {
  const selected = override ? override.name : env.whatsapp.provider;
  const p = activeProvider();
  return { selected, active: !!p, simulated: !!p?.simulated };
}
