// Labels for the state of a WhatsApp notice in the admin panel (no server-only code: usable anywhere).
export interface NotificationLike {
  status: "PENDING" | "SENDING" | "SENT" | "DELIVERED" | "FAILED";
  attempts: number;
  lastError: string | null;
  provider: string;
}

const HINTS: Record<string, string> = {
  no_recipient: "для аптеки не указан рабочий номер WhatsApp (раздел «WhatsApp-получатели»)",
  recipient_removed: "номер получателя удалён или отключён",
  order_erased: "данные покупателя удалены",
  adapter_not_implemented: "адаптер бота ещё не подключён",
  mock_unavailable: "тестовая ошибка mock-провайдера",
  mock_rejected: "тестовый отказ mock-провайдера",
};

export function describeNotification(n: NotificationLike): { label: string; tone: "ok" | "wait" | "bad"; hint: string | null } {
  const simulated = n.provider === "mock" ? " (тест, не отправлено)" : "";
  const hint = n.lastError ? (HINTS[n.lastError] ?? null) : null;
  switch (n.status) {
    case "DELIVERED":
      return { label: `доставлено${simulated}`, tone: "ok", hint };
    case "SENT":
      return { label: `отправлено${simulated}`, tone: "ok", hint };
    case "SENDING":
      return { label: "отправляется…", tone: "wait", hint };
    case "FAILED":
      return { label: "ошибка отправки", tone: "bad", hint };
    default:
      return { label: n.attempts > 0 ? "ожидает повтора" : "ожидает отправки", tone: "wait", hint };
  }
}
