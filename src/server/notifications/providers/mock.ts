import type { OrderNotificationProvider, SendResult } from "../provider";

/**
 * Sends nothing: for checking the flow end to end (queue, admin panel, retries) without any messaging account.
 * Test hook: a recipient number ending in 0000 fails with a retryable error, ending in 9999 with a permanent one.
 * Never treat a "sent" notice from this provider as a real message.
 */
export const mockProvider: OrderNotificationProvider = {
  name: "mock",
  simulated: true,
  isConfigured: () => true,
  async send(message): Promise<SendResult> {
    if (message.to.endsWith("0000")) return { ok: false, retryable: true, code: "mock_unavailable" };
    if (message.to.endsWith("9999")) return { ok: false, retryable: false, code: "mock_rejected" };
    return { ok: true, providerMessageId: `mock-${message.idempotencyKey}` };
  },
};
