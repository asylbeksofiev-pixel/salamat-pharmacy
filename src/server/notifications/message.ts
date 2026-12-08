// Text of the cashier notice. Pure function: the same input always gives the same text, easy to test.
// Contents: request number, branch, items (name, article, quantity, price only when confirmed), the customer's name,
// phone and comment, and a link to the admin panel (which requires login). Nothing else: no address typed for the
// "nearest pharmacy" search, no search or browsing history, no IP.

export interface MessageOrder {
  id: string;
  publicId: string;
  customerName: string;
  customerPhone: string;
  customerComment: string | null;
  totalKzt: number | null;
  hasUnpricedItems: boolean;
  pharmacy: { name: string | null; addressRu: string };
  items: { nameSnapshot: string; skuSnapshot: string | null; quantity: number; unitPriceKzt: number | null }[];
}

/** One line of text from customer input: no line breaks (cannot fake extra lines) and a length cap. */
function oneLine(s: string, max: number): string {
  const t = s.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export function kzt(n: number): string {
  return `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(n).replace(/[\u00a0\u202f]/g, " ")} ₸`;
}

function article(sku: string | null): string {
  // "#123" is an internal catalogue id kept when a product has no article: it is not an article.
  return sku && !sku.startsWith("#") ? `арт. ${oneLine(sku, 40)}` : "арт. не указан";
}

export function buildOrderMessage(order: MessageOrder, appUrl: string): string {
  const lines = order.items.map((i, n) => {
    const price = i.unitPriceKzt !== null ? kzt(i.unitPriceKzt) : "цена уточняется";
    return `${n + 1}. ${oneLine(i.nameSnapshot, 120)} — ${article(i.skuSnapshot)} — ${i.quantity} шт. — ${price}`;
  });
  const where = order.pharmacy.name ? `${oneLine(order.pharmacy.name, 80)}, ${order.pharmacy.addressRu}` : order.pharmacy.addressRu;
  const out = [
    `Новая заявка № ${order.publicId}`,
    `Аптека: ${where}`,
    "Товары:",
    ...lines,
    order.totalKzt !== null && !order.hasUnpricedItems ? `Предварительная сумма: ${kzt(order.totalKzt)}` : "Сумма: цена уточняется",
    `Клиент: ${oneLine(order.customerName, 80)}`,
    `Телефон: ${oneLine(order.customerPhone, 20)}`,
  ];
  if (order.customerComment) out.push(`Комментарий: ${oneLine(order.customerComment, 300)}`);
  out.push(
    "Это заявка, не оплаченный заказ: подтвердите наличие и цену покупателю по телефону.",
    `Открыть в админке: ${appUrl}/admin/orders/${order.id}`,
  );
  return out.join("\n");
}
