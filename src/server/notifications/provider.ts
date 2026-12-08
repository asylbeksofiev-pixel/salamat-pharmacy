// Interface between the order queue and a messaging channel. The queue (queue.ts) knows nothing about any WhatsApp
// vendor; a vendor is one file in ./providers that implements this interface and is registered in ./registry.ts.
// Implementations must never put tokens, phone numbers or message text into error codes, logs or return values.

export interface OutgoingMessage {
  /** Recipient number in E.164 (+7XXXXXXXXXX). */
  to: string;
  text: string;
  /** Stable per notification: pass it to the vendor as an idempotency key if the vendor supports one. */
  idempotencyKey: string;
}

export type SendResult =
  | { ok: true; providerMessageId?: string }
  /** `code` is a short technical code like "http_503" or "rate_limited" (letters, digits, _ . : -). */
  | { ok: false; retryable: boolean; code: string };

export interface DeliveryReceipt {
  providerMessageId: string;
  status: "delivered" | "failed";
  code?: string;
}

export interface OrderNotificationProvider {
  /** Short stable name written to OrderNotification.provider. */
  readonly name: string;
  /** True when nothing real is sent (the admin panel labels such notices as a test). */
  readonly simulated: boolean;
  /** False while credentials/documentation are missing: the queue then does not enqueue anything. */
  isConfigured(): boolean;
  send(message: OutgoingMessage): Promise<SendResult>;
  /**
   * Delivery-status webhook. Must verify the vendor's signature from the raw request and return null when it does not
   * match. Leave undefined if the vendor sends no delivery statuses: the webhook route is then disabled.
   */
  parseWebhook?(req: Request): Promise<DeliveryReceipt[] | null>;
}
