// Pickup codes as typed by a barcode scanner or a person, and the shapes the pickup desk API answers with.
// Shared by the server (src/server/orders/pickup.ts) and the cashier's page; no secrets here.
//
// Barcode: 20 digits, "91" + 18 digits derived from a random seed (about 60 bits — cannot be guessed), Code 128 set C.
// Manual code: 6 digits for when the scanner cannot read the phone screen. Neither contains the order number,
// the customer's name or phone, the products or an article: they only point to the order through a keyed hash.

export const PICKUP_BARCODE_PREFIX = "91";
export const PICKUP_BARCODE_LENGTH = 20;
export const PICKUP_SHORT_LENGTH = 6;

/**
 * A USB scanner in keyboard (HID) mode presses keys, so what reaches the page depends on the computer's layout. On the
 * standard Windows Kazakh layout the number row types Kazakh letters (2 → ә, 3 → і, …). The cashier page reads the
 * physical key (KeyboardEvent.code) to avoid this; this map is the fallback for pasted text and other input paths.
 */
const KAZAKH_NUMBER_ROW: Record<string, string> = { ә: "2", і: "3", ң: "4", ғ: "5", ү: "8", ұ: "9", қ: "0" };

export function normalizeScannerInput(raw: string): string {
  let out = "";
  for (const ch of raw.normalize("NFC").toLowerCase()) {
    if (ch >= "0" && ch <= "9") out += ch;
    else if (KAZAKH_NUMBER_ROW[ch]) out += KAZAKH_NUMBER_ROW[ch];
  }
  return out;
}

export type ParsedPickupInput =
  | { kind: "barcode"; value: string }
  | { kind: "short"; value: string }
  | { kind: "empty" }
  /** EAN-8 / UPC-A / EAN-13 / GTIN-14 — the cashier scanned a product instead of the customer's phone. */
  | { kind: "product_barcode" }
  /** S-XXXX-XXXX: the order number is not a secret (read out on the phone, sent in e-mails) and opens nothing. */
  | { kind: "order_number" }
  | { kind: "invalid" };

export function parsePickupInput(raw: string): ParsedPickupInput {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: "empty" };
  if (/^[SЫ]-?[2-9A-Z]{4}-?[2-9A-Z]{4}$/i.test(trimmed)) return { kind: "order_number" };
  // Some scanners are set up to send an AIM symbology prefix (]C0 … ]C2 for Code 128): drop it.
  const digits = normalizeScannerInput(trimmed.replace(/^\][Cc][0-4]/, ""));
  if (digits.length === PICKUP_BARCODE_LENGTH && digits.startsWith(PICKUP_BARCODE_PREFIX)) return { kind: "barcode", value: digits };
  if (digits.length === PICKUP_SHORT_LENGTH) return { kind: "short", value: digits };
  if ([8, 12, 13, 14].includes(digits.length)) return { kind: "product_barcode" };
  return { kind: "invalid" };
}

/** "482913" → "482 913": easier to read out and to type. */
export function formatShortCode(code: string): string {
  return code.length === PICKUP_SHORT_LENGTH ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

export type PickupState = "ready" | "not_ready" | "issued";

export interface PickupItemView {
  id: string;
  name: string;
  article: string | null;
  quantity: number;
  unitPriceKzt: number | null;
  lineTotalKzt: number | null;
  prescription: "PRESCRIPTION" | "NON_PRESCRIPTION" | "UNKNOWN";
}

export interface PickupOrderView {
  id: string;
  publicId: string;
  status: "NEW" | "PROCESSING" | "CONFIRMED" | "READY" | "COMPLETED" | "CANCELLED";
  state: PickupState;
  pharmacy: { id: string; address: string };
  createdAt: string;
  confirmedAt: string | null;
  readyAt: string | null;
  items: PickupItemView[];
  totalKzt: number | null;
  hasUnpricedItems: boolean;
  /** Only for staff allowed to see contacts in this pharmacy; null otherwise or after anonymisation. */
  customer: { name: string; phone: string } | null;
  customerHidden: "no_permission" | "anonymized" | null;
  /** Ordered for a loved one: someone else picks it up. Name and phone only with orders.contacts. */
  forOther: boolean;
  recipient: { name: string; phone: string } | null;
  issuedAt: string | null;
  issuedBy: string | null;
  codeExpiresAt: string | null;
  /** How the code on screen was entered. */
  via: "barcode" | "manual_code";
}

export type PickupErrorCode =
  | "invalid"
  | "product_barcode"
  | "order_number"
  | "not_found"
  | "expired"
  | "cancelled"
  | "wrong_branch"
  | "not_ready"
  | "already_issued"
  | "changed"
  | "rate_limited"
  | "no_station"
  | "forbidden"
  | "unauthorized"
  | "unavailable";

export type PickupLookupResponse =
  | { ok: true; order: PickupOrderView }
  | { ok: false; error: PickupErrorCode; publicId?: string; order?: PickupOrderView; retryAfterSec?: number };

export type PickupIssueResponse =
  | { ok: true; order: PickupOrderView; issuedAt: string; issuedBy: string }
  | { ok: false; error: PickupErrorCode; publicId?: string; order?: PickupOrderView; retryAfterSec?: number };

/** Messages for the cashier (the admin panel is in Russian). None of them tells anything about someone else's order. */
export const PICKUP_ERROR_MESSAGES: Record<PickupErrorCode, { title: string; text: string }> = {
  invalid: { title: "Это не код заказа", text: "Код заказа — штрихкод на экране телефона покупателя или 6 цифр под ним. Отсканируйте ещё раз или введите 6 цифр." },
  product_barcode: { title: "Это штрихкод товара", text: "Отсканируйте штрихкод заказа с экрана телефона покупателя или введите 6 цифр под ним." },
  order_number: { title: "Номер заказа не подтверждает получение", text: "Попросите покупателя открыть страницу заказа и показать штрихкод или назвать 6 цифр под ним." },
  not_found: { title: "Код не найден", text: "Проверьте цифры. Если покупатель оформлял заказ давно, попросите обновить страницу заказа на телефоне." },
  expired: { title: "Срок действия кода истёк", text: "Заказ не выдаётся по этому коду. Передайте его номер оператору — он проверит заказ и свяжется с покупателем." },
  cancelled: { title: "Заказ отменён", text: "Этот заказ не выдаётся. Предложите покупателю оформить новый заказ." },
  wrong_branch: { title: "Заказ оформлен в другую аптеку", text: "Здесь его выдать нельзя. Адрес нужной аптеки покупатель видит на странице заказа в телефоне." },
  not_ready: { title: "Заказ ещё не готов к выдаче", text: "Выдать можно после того, как заказ переведут в статус «Готова к выдаче»." },
  already_issued: { title: "Заказ уже выдан", text: "Повторная выдача невозможна." },
  changed: { title: "Заказ изменился", text: "Отсканируйте код ещё раз, чтобы увидеть актуальные данные." },
  rate_limited: { title: "Слишком много неверных кодов", text: "Ввод временно ограничен для защиты от подбора кодов. Подождите и попробуйте снова." },
  no_station: { title: "Выберите аптеку", text: "Укажите аптеку, в которой вы выдаёте заказы." },
  forbidden: { title: "Нет доступа к этой аптеке", text: "Выдавать заказы можно только в аптеках, назначенных вашей учётной записи." },
  unauthorized: { title: "Сеанс завершён", text: "Войдите в админ-панель снова." },
  unavailable: { title: "База данных временно недоступна", text: "Ничего не изменилось. Подождите минуту и отсканируйте код ещё раз." },
};

/** Shown on the scanner check page. Same length and symbology as an order barcode, but the "90" prefix opens nothing. */
export const SCANNER_TEST_BARCODE = "90246813579135792468";
