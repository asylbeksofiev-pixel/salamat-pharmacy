// Order pickup by barcode, end to end on the production build: the customer's checkout on a phone, the barcode on
// their order page (read back from a screenshot by a real decoder), the cashier's "Выдача заказов" page with keyboard
// input as a USB scanner sends it, the confirmation and what ends up in the database.
import AxeBuilder from "@axe-core/playwright";
import { devices, expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { db, PRODUCT, resetLimits } from "./helpers";
import { readCode128 } from "../tests/support/read-barcode";

test.describe.configure({ mode: "serial" });

async function pharmacyId(code: string) {
  return (await db.pharmacy.findUniqueOrThrow({ where: { code } })).id;
}

/** A customer orders one product for pickup in SAL-01 and lands on their order page. */
async function placeOrder(browser: Browser, opts: { phone?: boolean } = {}): Promise<{ ctx: BrowserContext; page: Page; publicId: string; orderId: string }> {
  await resetLimits();
  const ctx = await browser.newContext(opts.phone ? { ...devices["Pixel 7"] } : {});
  await ctx.addCookies([{ name: "salamat_pharmacy", value: await pharmacyId("SAL-01"), url: test.info().project.use.baseURL! }]);
  const page = await ctx.newPage();
  await page.goto(`${PRODUCT}?sku=paratsetamol-500-mg-10-tabl`);
  await page.getByRole("region", { name: "Цена в аптеке" }).getByRole("button", { name: "В корзину" }).click();
  await page.goto("/checkout");
  await page.getByLabel("Имя").fill(`E2E pickup ${Date.now()}`);
  await page.getByLabel("Телефон").fill("87011234567");
  await page.locator("input[name=consent]").check();
  await page.getByRole("button", { name: "Заказать" }).click();
  await page.waitForURL(/\/order\/success\/S-/);
  const publicId = page.url().split("/").pop()!;
  const order = await db.order.findUniqueOrThrow({ where: { publicId } });
  return { ctx, page, publicId, orderId: order.id };
}

async function axeViolations(page: Page) {
  // After a client-side navigation Next.js streams the <title> in a moment after the content.
  await expect(page).toHaveTitle(/SALAMAT/);
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  return result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

/** Reads the barcode shown on the customer's page from a screenshot (as a scanner would see the screen). */
async function barcodeOnScreen(page: Page): Promise<string> {
  const svg = page.getByRole("img", { name: "Штрихкод для получения заказа" }).first();
  const found = await readCode128(await svg.screenshot());
  expect(found).toHaveLength(1);
  return found[0];
}

async function cashierDesk(browser: Browser, email: string): Promise<{ ctx: BrowserContext; page: Page; input: ReturnType<Page["locator"]> }> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/admin/login");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Пароль").fill(process.env.DEMO_STAFF_PASSWORD || "salamat-demo-2026");
  await page.getByRole("button", { name: "Войти" }).click();
  // A cashier lands straight on the pickup desk.
  await page.waitForURL(/\/admin(\/pickup)?$/);
  if (!page.url().endsWith("/admin/pickup")) await page.goto("/admin/pickup");
  const input = page.locator("#pickup-code");
  // With one pharmacy the field is ready at once; staff with several choose the pharmacy first.
  if (await input.isEnabled()) await expect(input).toBeFocused();
  return { ctx, page, input };
}

/** What a USB scanner in keyboard mode does: one key press per character, then Enter. */
async function scan(page: Page, text: string, enter = true) {
  await page.keyboard.type(text, { delay: 5 });
  if (enter) await page.keyboard.press("Enter");
}

/**
 * A scanner on a computer whose layout types letters on the number row (the Kazakh layout: 2 → ә, 3 → і …): the key
 * events carry the physical key (Digit2) but a letter as the character.
 */
async function scanWithLetterLayout(page: Page, digits: string, enter = true) {
  const cdp = await page.context().newCDPSession(page);
  const letters: Record<string, string> = { "0": "қ", "1": "!", "2": "ә", "3": "і", "4": "ң", "5": "ғ", "6": ",", "7": ".", "8": "ү", "9": "ұ" };
  for (const d of digits) {
    const base = { key: letters[d], code: `Digit${d}`, windowsVirtualKeyCode: 48 + Number(d) };
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", text: letters[d], unmodifiedText: letters[d], ...base });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  }
  if (enter) {
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  }
  await cdp.detach();
}

/** What the operator does in the order card: New → Confirmed → Ready for pickup. */
async function operatorMarksReady(browser: Browser, orderId: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const { loginAdmin } = await import("./helpers");
  await loginAdmin(page, "operator@salamat.local");
  await page.goto(`/admin/orders/${orderId}`);
  for (const [value, label] of [["CONFIRMED", "Подтверждена"], ["READY", "Готова к выдаче"]]) {
    await page.getByLabel("Новый статус").selectOption(value);
    await page.getByRole("button", { name: "Применить" }).click();
    await expect(page.locator("main")).toContainText(`Статус: ${label}`);
  }
  await ctx.close();
}

test("pickup: order on a phone → barcode → cashier scans → confirms once → database", async ({ browser }) => {
  const customer = await placeOrder(browser, { phone: true });
  const { page: phone, publicId, orderId } = customer;
  const main = phone.locator("main");

  // The order page right after checkout: number, pharmacy, status, items, the code — and an honest "not confirmed yet".
  await expect(main).toContainText(publicId);
  await expect(phone.getByTestId("order-status")).toHaveText("Заявка получена");
  await expect(main).toContainText("Заказ ещё не подтверждён");
  await expect(main).toContainText("Цены и наличие ещё не подтверждены аптекой");
  await expect(main).toContainText("Асфендиярова");
  await expect(main).toContainText("Парацетамол 500 мг №10 табл.");
  await expect(main).not.toContainText("Заказ готов к выдаче");
  await expect(main).toContainText("Покажите этот код сотруднику аптеки при получении");
  const shortCode = (await phone.getByTestId("pickup-short-code").textContent())!.replace(/\s/g, "");
  expect(shortCode).toMatch(/^\d{6}$/);
  expect(await axeViolations(phone)).toEqual([]);

  // The barcode on the page is readable from a screenshot of a phone screen (DPR 2.625), inline and full screen.
  const inline = await barcodeOnScreen(phone);
  expect(inline).toMatch(/^91\d{18}$/);
  await phone.getByRole("button", { name: "Показать штрихкод" }).click();
  const dialog = phone.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const box = (await dialog.getByRole("img").boundingBox())!;
  expect(box.width).toBeGreaterThan(300); // as wide as the phone allows
  expect(await readCode128(await dialog.getByRole("img").screenshot())).toEqual([inline]);
  await expect(dialog).toContainText(publicId);
  await dialog.getByRole("button", { name: "Закрыть" }).click();
  await expect(dialog).toBeHidden();

  // Nothing personal or product-related in the code.
  const saved = await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: { include: { variant: true } } } });
  for (const part of [publicId.replace(/-/g, ""), "7011234567", saved.items[0].variant?.salamatSku ?? "-", saved.items[0].variant?.barcode ?? "-"]) {
    expect(inline).not.toContain(part);
  }

  // Not ready yet: the cashier sees it, without a confirm button.
  const desk = await cashierDesk(browser, "cashier@salamat.local");
  await scan(desk.page, inline);
  await expect(desk.page.getByTestId("pickup-order-number")).toHaveText(publicId);
  await expect(desk.page.locator("main")).toContainText("Заказ ещё не готов к выдаче");
  await expect(desk.page.getByRole("button", { name: "Подтвердить выдачу" })).toHaveCount(0);

  await operatorMarksReady(browser, orderId);
  await phone.reload();
  await expect(phone.getByTestId("order-status")).toHaveText("Готов к получению");
  await expect(main).toContainText("Заказ готов к выдаче");

  // Scan: the order opens with everything needed to hand it over; nothing changes until the button is pressed.
  await expect(desk.input).toBeFocused();
  await scan(desk.page, inline);
  const card = desk.page.getByRole("region", { name: `Заказ ${publicId}` });
  await expect(card).toBeVisible();
  await expect(desk.page.getByTestId("pickup-order-status")).toHaveText("Готова к выдаче");
  await expect(card).toContainText("Парацетамол 500 мг №10 табл.");
  await expect(card).toContainText("Асфендиярова");
  await expect(card).toContainText("сканированием штрихкода");
  await expect(card).toContainText("Контакты покупателя видны только операторам");
  await expect(card).not.toContainText("7011234567");
  await expect(desk.input).toHaveValue("");
  expect((await db.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe("READY");
  expect(await axeViolations(desk.page)).toEqual([]);

  await desk.page.getByRole("button", { name: "Подтвердить выдачу" }).click();
  const done = desk.page.getByRole("status").filter({ hasText: "выдан" });
  await expect(done).toContainText(`Заказ ${publicId} выдан`);
  await expect(done).toContainText("Демо Кассир SAL-01");
  await expect(desk.page.getByTestId("issued-at")).not.toBeEmpty();
  await expect(desk.input).toBeFocused(); // ready for the next scan

  const issued = await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { issuedBy: true, events: { orderBy: { createdAt: "asc" } }, pickupCode: true } });
  expect(issued.status).toBe("COMPLETED");
  expect(issued.issuedBy?.email).toBe("cashier@salamat.local");
  expect(Date.now() - issued.issuedAt!.getTime()).toBeLessThan(120_000);
  expect(issued.events.at(-1)).toMatchObject({ fromStatus: "READY", toStatus: "COMPLETED", via: "barcode", adminUserId: issued.issuedById });
  expect(issued.pickupCode?.revokedReason).toBe("issued");

  // Scanning again: "already issued", with the time and the staff member, no button.
  await scan(desk.page, inline);
  await expect(desk.page.locator("main")).toContainText("Заказ уже выдан");
  await expect(desk.page.locator("main")).toContainText("Демо Кассир SAL-01");
  await expect(desk.page.getByRole("button", { name: "Подтвердить выдачу" })).toHaveCount(0);
  // …and the 6-digit code no longer works either.
  await scan(desk.page, shortCode);
  await expect(desk.page.locator("main")).toContainText("Заказ уже выдан");
  expect(await db.orderEvent.count({ where: { orderId, toStatus: "COMPLETED" } })).toBe(1);

  // The customer's page shows the order as handed over and no longer shows a code.
  await phone.reload();
  await expect(phone.getByTestId("order-status")).toHaveText("Выдан");
  await expect(main).toContainText("Заказ выдан");
  await expect(phone.getByRole("button", { name: "Показать штрихкод" })).toHaveCount(0);
  await expect(phone.getByTestId("pickup-short-code")).toHaveCount(0);

  await desk.ctx.close();
  await customer.ctx.close();
});

test("pickup: 6-digit code by hand and with a letter keyboard layout; another pharmacy sees nothing", async ({ browser }) => {
  const customer = await placeOrder(browser);
  const { publicId, orderId } = customer;
  const shortCode = (await customer.page.getByTestId("pickup-short-code").textContent())!.replace(/\s/g, "");

  // The SAL-02 cashier: "another pharmacy", no order number, no items.
  const other = await cashierDesk(browser, "cashier2@salamat.local");
  await scan(other.page, shortCode);
  await expect(other.page.locator("main")).toContainText("Заказ оформлен в другую аптеку");
  await expect(other.page.locator("main")).not.toContainText(publicId);
  await expect(other.page.locator("main")).not.toContainText("Парацетамол");
  await expect(other.page.getByTestId("pickup-order-number")).toHaveCount(0);
  // Even a direct API call with the order's own pharmacy is refused: SAL-01 is not assigned to this cashier.
  const api = await other.page.request.post("/api/admin/pickup/lookup", { data: { code: shortCode, pharmacyId: await pharmacyId("SAL-01") } });
  expect(api.status()).toBe(403);
  expect(JSON.stringify(await api.json())).not.toContain(publicId);

  // SAL-01: typed on a layout that puts letters (or punctuation) on the number row — every key still gives its digit…
  const desk = await cashierDesk(browser, "cashier@salamat.local");
  await scanWithLetterLayout(desk.page, "1234567890", false);
  await expect(desk.input).toHaveValue("1234567890");
  await desk.input.fill("");
  // …and the order is found; not ready yet.
  await scanWithLetterLayout(desk.page, shortCode);
  await expect(desk.page.getByTestId("pickup-order-number")).toHaveText(publicId);
  await expect(desk.page.locator("main")).toContainText("вручную (6 цифр)");
  await expect(desk.page.getByRole("button", { name: "Подтвердить выдачу" })).toHaveCount(0);

  await operatorMarksReady(browser, orderId);
  // By hand with a space, as read out by the customer; the search starts by itself after a short pause.
  await desk.input.pressSequentially(`${shortCode.slice(0, 3)} ${shortCode.slice(3)}`, { delay: 30 });
  await expect(desk.page.getByTestId("pickup-order-status")).toHaveText("Готова к выдаче");
  await desk.page.getByRole("button", { name: "Подтвердить выдачу" }).click();
  await expect(desk.page.getByRole("status").filter({ hasText: "выдан" })).toContainText(`Заказ ${publicId} выдан`);
  const ev = await db.orderEvent.findFirstOrThrow({ where: { orderId, toStatus: "COMPLETED" } });
  expect(ev.via).toBe("manual_code");

  await other.ctx.close();
  await desk.ctx.close();
  await customer.ctx.close();
});

test("pickup: two cashiers press «Подтвердить выдачу» at the same time — the order is issued once", async ({ browser }) => {
  const customer = await placeOrder(browser);
  const barcode = await barcodeOnScreen(customer.page);
  await operatorMarksReady(browser, customer.orderId);
  const a = await cashierDesk(browser, "cashier@salamat.local");
  const b = await cashierDesk(browser, "operator@salamat.local");
  // The operator has several pharmacies to choose from.
  await b.page.getByLabel("Аптека, в которой вы выдаёте заказы").selectOption(await pharmacyId("SAL-01"));
  await b.input.focus();
  await scan(a.page, barcode);
  await scan(b.page, barcode);
  const buttons = [a, b].map((d) => d.page.getByRole("button", { name: "Подтвердить выдачу" }));
  await Promise.all(buttons.map((btn) => expect(btn).toBeVisible()));
  await Promise.all(buttons.map((btn) => btn.click()));
  await Promise.all(buttons.map((btn) => expect(btn).toHaveCount(0)));
  const outcomes = await Promise.all(
    [a, b].map(async (d) => {
      const main = d.page.locator("main");
      await expect(main).toContainText(/Заказ \S+ выдан|Заказ уже выдан/);
      return (await main.textContent())!.includes("Заказ уже выдан") ? "already" : "issued";
    }),
  );
  expect(outcomes.sort()).toEqual(["already", "issued"]);
  expect(await db.orderEvent.count({ where: { orderId: customer.orderId, toStatus: "COMPLETED" } })).toBe(1);
  expect(await db.auditLog.count({ where: { action: "order.issue", entityId: customer.orderId } })).toBe(1);
  await a.ctx.close();
  await b.ctx.close();
  await customer.ctx.close();
});

test("pickup: the desk API is for signed-in staff only; the order page needs the customer's own browser", async ({ browser, request, baseURL }) => {
  const anon = await request.post("/api/admin/pickup/lookup", { data: { code: "123456", pharmacyId: "x" }, headers: { Origin: baseURL! } });
  expect(anon.status()).toBe(401);
  const issue = await request.post("/api/admin/pickup/issue", { data: { code: "123456", pharmacyId: "x", orderId: "x" }, headers: { Origin: baseURL! } });
  expect(issue.status()).toBe(401);
  // A signed-in cashier's browser tricked by another site: refused before anything else.
  const desk = await cashierDesk(browser, "cashier@salamat.local");
  const cross = await desk.page.request.post("/api/admin/pickup/lookup", { data: { code: "123456", pharmacyId: await pharmacyId("SAL-01") }, headers: { Origin: "https://evil.example" } });
  expect(cross.status()).toBe(403);
  // Scanner check page: shows what arrived, whether it matches the test code and how input ended.
  await desk.page.goto("/admin/pickup/help");
  await desk.page.locator("#scanner-test").click();
  await scan(desk.page, "90246813579135792468");
  const result = desk.page.getByTestId("scanner-result");
  await expect(result).toContainText("90246813579135792468");
  await expect(result).toContainText(/Цифры совпадают с кодом\s*да/);
  await expect(result).toContainText(/Клавиша в конце\s*Enter/);
  // The cashier role opens nothing else in the admin panel.
  await desk.page.goto("/admin/orders");
  await expect(desk.page).toHaveURL(/\/admin\/pickup\?denied=1$/);
  await desk.ctx.close();

  // Someone with only the order number (and a made-up cookie) sees no code.
  const customer = await placeOrder(browser);
  const stranger = await browser.newContext();
  await stranger.addCookies([{ name: `salamat_order_${customer.publicId}`, value: "1", url: baseURL! }]);
  const page = await stranger.newPage();
  await page.goto(`/order/success/${customer.publicId}`);
  await expect(page.locator("main")).toContainText(customer.publicId);
  await expect(page.getByRole("button", { name: "Показать штрихкод" })).toHaveCount(0);
  await expect(page.getByTestId("pickup-short-code")).toHaveCount(0);
  await stranger.close();
  await customer.ctx.close();
});
