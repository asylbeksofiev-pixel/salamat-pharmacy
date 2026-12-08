import { describe, expect, it } from "vitest";
import { buildOrderMessage, type MessageOrder } from "@/server/notifications/message";
import { describeNotification } from "@/lib/notification-labels";
import { nextDelayMs, safeCode } from "@/server/notifications/queue";

const base: MessageOrder = {
  id: "cabc123",
  publicId: "S-ABCD-2345",
  customerName: "Айгерим",
  customerPhone: "+77011234567",
  customerComment: null,
  totalKzt: 9000,
  hasUnpricedItems: false,
  pharmacy: { name: null, addressRu: "г. Астана, ул. Тестовая, 1" },
  items: [
    { nameSnapshot: "Парацетамол 500 мг №10", skuSnapshot: "A-100", quantity: 2, unitPriceKzt: null },
    { nameSnapshot: "Аспирин", skuSnapshot: "A-200", quantity: 1, unitPriceKzt: 4500 },
  ],
};

describe("cashier message", () => {
  it("shows unpriced items as «цена уточняется» and invents no total", () => {
    const text = buildOrderMessage({ ...base, totalKzt: 4500, hasUnpricedItems: true }, "https://example.kz");
    expect(text).toContain("1. Парацетамол 500 мг №10 — арт. A-100 — 2 шт. — цена уточняется");
    expect(text).toContain("2. Аспирин — арт. A-200 — 1 шт. — 4 500 ₸");
    expect(text).toContain("Сумма: цена уточняется");
    expect(text).not.toContain("Предварительная сумма");
  });
  it("shows a preliminary total only when every price is known", () => {
    const text = buildOrderMessage({ ...base, items: base.items.map((i) => ({ ...i, unitPriceKzt: 4500 })), totalKzt: 13500 }, "https://example.kz");
    expect(text).toContain("Предварительная сумма: 13 500 ₸");
  });
  it("links only to the admin panel and says the request is not a paid order", () => {
    const text = buildOrderMessage(base, "https://example.kz");
    expect(text).toContain("Открыть в админке: https://example.kz/admin/orders/cabc123");
    expect(text).toContain("не оплаченный заказ");
    expect(text.match(/https?:\/\//g)).toHaveLength(1);
  });
  it("does not print an internal catalogue id as an article and cannot be spoofed with line breaks", () => {
    const text = buildOrderMessage({ ...base, customerName: "Иван\nТелефон: 000", customerComment: "а\n\nб", items: [{ nameSnapshot: "X", skuSnapshot: "#123", quantity: 1, unitPriceKzt: null }] }, "https://example.kz");
    expect(text).toContain("арт. не указан");
    expect(text).not.toContain("#123");
    expect(text.split("\n").filter((l) => l.startsWith("Телефон:"))).toHaveLength(1);
    expect(text).toContain("Клиент: Иван Телефон: 000");
  });
});

describe("notification helpers", () => {
  it("labels states and marks mock as not sent", () => {
    expect(describeNotification({ status: "SENT", attempts: 1, lastError: null, provider: "mock" }).label).toContain("не отправлено");
    expect(describeNotification({ status: "FAILED", attempts: 5, lastError: "no_recipient", provider: "x" }).hint).toContain("рабочий номер");
    expect(describeNotification({ status: "PENDING", attempts: 2, lastError: "http_503", provider: "x" }).label).toBe("ожидает повтора");
  });
  it("backs off and never stores free text as an error", () => {
    expect(nextDelayMs(1)).toBe(60_000);
    expect(nextDelayMs(9)).toBe(60 * 60_000);
    expect(safeCode("http_503")).toBe("http_503");
    expect(safeCode("Invalid number +77011234567: bad")).toBe("unknown");
  });
});
