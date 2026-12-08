// Order help, ordering for a loved one, order tracking, "My orders" + repeat, and "Ask a pharmacist":
// customer scenarios end to end against the real database (no mocked statuses, numbers or answers).
import { expect, test, type Browser } from "@playwright/test";
import { db, loginAdmin, PRODUCT, resetLimits } from "./helpers";

const SKU = "paratsetamol-500-mg-10-tabl";

async function pharmacyId(code: string) {
  return (await db.pharmacy.findUniqueOrThrow({ where: { code } })).id;
}

async function customer(browser: Browser) {
  const ctx = await browser.newContext();
  await ctx.addCookies([{ name: "salamat_pharmacy", value: await pharmacyId("SAL-01"), url: test.info().project.use.baseURL! }]);
  return { ctx, page: await ctx.newPage() };
}

test("order help: the dialog says the number is coming and offers no fake call button", async ({ browser }) => {
  const { ctx, page } = await customer(browser);
  await page.goto(`${PRODUCT}?sku=${SKU}`);
  await page.getByRole("region", { name: "Цена в аптеке" }).getByRole("button", { name: "В корзину" }).click();
  await page.goto("/cart");
  await page.getByTestId("order-help-button").first().click();
  const dialog = page.getByRole("dialog", { name: "Помощь с заказом" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("order-help-soon")).toHaveText("Номер скоро появится");
  // Only the selected pharmacy's real phone may be dialled; there is no order-help number yet.
  const tels = await dialog.locator("a[href^='tel:']").count();
  expect(tels).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await ctx.close();
});

test("order for a loved one → tracking → my orders → repeat; another browser sees nothing", async ({ browser }) => {
  await resetLimits();
  const { ctx, page } = await customer(browser);
  await page.goto(`${PRODUCT}?sku=${SKU}`);
  await page.getByRole("region", { name: "Цена в аптеке" }).getByRole("button", { name: "В корзину" }).click();
  await page.goto("/checkout");
  await page.getByTestId("for-other").click();
  const recipient = page.getByTestId("recipient-fields");
  await expect(recipient).toBeVisible();
  await page.locator("input[name=name]").fill(`E2E близкий ${Date.now()}`);
  await page.locator("input[name=phone]").fill("87011234567");
  await page.locator("input[name=consent]").check();
  // Recipient is required once "for a loved one" is chosen.
  await page.getByRole("button", { name: "Заказать" }).click();
  await expect(recipient).toContainText("Укажите имя получателя");
  await page.locator("input[name=recipientName]").fill("Сауле");
  await page.locator("input[name=recipientPhone]").fill("87025554433");
  // Delivery is not connected: no delivery option is offered.
  await expect(page.getByRole("radio", { name: /Доставка/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Заказать" }).click();
  await page.waitForURL(/\/order\/success\/S-/);
  const publicId = page.url().split("/").pop()!;

  const saved = await db.order.findUniqueOrThrow({ where: { publicId } });
  expect(saved).toMatchObject({ forOther: true, recipientName: "Сауле", recipientPhone: "+77025554433", status: "NEW" });
  expect(saved.ownerKeyHash).toBeTruthy();

  // Tracking: five pickup stages, the first is current, the last update date and the branch address are shown.
  const tracker = page.getByTestId("order-tracker");
  await expect(tracker.getByTestId("track-received")).toHaveAttribute("data-state", "current");
  await expect(tracker.getByTestId("track-issued")).toHaveAttribute("data-state", "upcoming");
  await expect(tracker).not.toContainText("Доставлен");
  await expect(page.getByTestId("order-updated-at")).toBeVisible();
  await expect(page.locator("main")).toContainText("Асфендиярова");
  await expect(page.locator("main")).toContainText("Сауле");

  // Staff move the order on in the admin panel; the customer's page follows the database.
  await db.$transaction([
    db.order.update({ where: { id: saved.id }, data: { status: "CONFIRMED" } }),
    db.orderEvent.create({ data: { orderId: saved.id, fromStatus: "NEW", toStatus: "CONFIRMED" } }),
  ]);
  await page.goto(`/order/${publicId}`);
  await expect(page.getByTestId("order-status")).toHaveText("Заказ собирается");
  await expect(page.getByTestId("track-assembling")).toHaveAttribute("data-state", "current");

  // My orders: this browser sees its order and can repeat it.
  await page.goto("/orders");
  const card = page.getByTestId("my-order").filter({ hasText: publicId });
  await expect(card).toBeVisible();
  await page.evaluate(() => localStorage.removeItem("salamat_cart_v1"));
  await card.getByTestId("repeat-order").click();
  await page.waitForURL(/\/cart$/);
  await expect(page.locator("main")).toContainText("Парацетамол 500 мг №10 табл.");

  // Another browser with the order number only: no status, no composition, no recipient.
  const other = await browser.newContext();
  const stranger = await other.newPage();
  await stranger.goto(`/order/${publicId}`);
  await expect(stranger.locator("main")).toContainText("видны только на устройстве, где он оформлен");
  await expect(stranger.locator("main")).not.toContainText("Парацетамол");
  await expect(stranger.locator("main")).not.toContainText("Сауле");
  await expect(stranger.getByTestId("order-tracker")).toHaveCount(0);
  await stranger.goto("/orders");
  await expect(stranger.locator("main")).not.toContainText(publicId);
  await other.close();
  await ctx.close();
});

test("ask a pharmacist: consent is required, the question is saved and staff see it with the product", async ({ browser }) => {
  await resetLimits();
  const { ctx, page } = await customer(browser);
  await page.goto(`${PRODUCT}?sku=${SKU}`);
  await page.getByTestId("ask-pharmacist").click();
  const dialog = page.getByRole("dialog", { name: "Вопрос фармацевту" });
  await expect(dialog).toContainText("Парацетамол");
  const text = `Есть ли в составе лактоза? e2e-${Date.now()}`;
  await dialog.getByTestId("ask-topic-composition").check();
  await dialog.getByLabel("Ваш вопрос").fill(text);
  await dialog.locator("input[name=phone]").fill("87011234567");
  await dialog.getByTestId("ask-submit").click();
  await expect(dialog).toContainText("Нужно согласие на обработку данных");
  await expect(dialog.getByTestId("ask-sent")).toHaveCount(0);
  expect(await db.pharmacistQuestion.count({ where: { question: text } })).toBe(0);

  await dialog.getByTestId("ask-consent").check();
  await dialog.getByTestId("ask-submit").click();
  await expect(page.getByTestId("ask-sent")).toBeVisible();
  const q = await db.pharmacistQuestion.findFirstOrThrow({ where: { question: text } });
  expect(q).toMatchObject({ topic: "composition", customerPhone: "+77011234567", status: "NEW" });
  expect(q.productName).toContain("Парацетамол");
  await ctx.close();

  const staff = await browser.newContext();
  const admin = await staff.newPage();
  await loginAdmin(admin, "operator@salamat.local");
  await admin.goto("/admin/questions");
  const row = admin.getByRole("row").filter({ hasText: text.slice(0, 30) });
  await expect(row).toContainText("Парацетамол");
  await row.getByRole("link").first().click();
  await expect(admin.getByTestId("question-text")).toHaveText(text);
  await staff.close();
});
