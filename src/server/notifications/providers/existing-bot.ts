import type { OrderNotificationProvider, SendResult } from "../provider";

/**
 * Adapter for the network's existing WhatsApp bot. NOT IMPLEMENTED ON PURPOSE: the bot's vendor, API address,
 * authorisation scheme and message format are not known, and nothing here may be guessed. When the owner provides the
 * official API documentation (see docs/whatsapp-notifications.md, "What to request from the bot owner"):
 *   1. read WHATSAPP_API_BASE_URL / WHATSAPP_API_TOKEN from `env.whatsapp` (server-side only);
 *   2. implement send() exactly as documented (template or free text, idempotency, error codes → retryable or not);
 *   3. implement parseWebhook() if the vendor posts delivery statuses (verify the signature first);
 *   4. flip isConfigured() to check the variables, and send one test message to a test number.
 * Until then isConfigured() is false, so no notices are queued and the admin panel says that WhatsApp is not connected.
 */
export const existingBotProvider: OrderNotificationProvider = {
  name: "existing-bot",
  simulated: false,
  isConfigured: () => false,
  async send(): Promise<SendResult> {
    return { ok: false, retryable: false, code: "adapter_not_implemented" };
  },
};
