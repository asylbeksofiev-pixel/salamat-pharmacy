import { expect, test } from "@playwright/test";
import { db, loginAdmin, resetLimits } from "./helpers";

test.beforeEach(resetLimits);

test("14. signed-out visitors cannot open the admin panel or admin APIs", async ({ page, request }) => {
  await page.goto("/admin/orders");
  await expect(page).toHaveURL(/\/admin\/login$/);
  expect((await request.get("/api/admin/export")).status()).toBe(403);
  // A forged cookie is not a session.
  await page.context().addCookies([{ name: "salamat_admin", value: "forged", url: "http://localhost:3100" }]);
  await page.goto("/admin/staff");
  await expect(page).toHaveURL(/\/admin\/login$/);
});

test("15. an operator cannot manage staff and roles", async ({ page }) => {
  await loginAdmin(page, "operator@salamat.local");
  await expect(page.getByRole("navigation", { name: "Разделы админ-панели" }).first()).not.toContainText("Сотрудники");
  await page.goto("/admin/staff");
  await expect(page).toHaveURL(/denied=1/);
  await expect(page.locator("main")).toContainText("Недостаточно прав");
  expect((await page.request.get("/api/admin/export")).status()).toBe(403);
});

test("16-17. import adds products, re-import makes no duplicates, bad rows go to the report", async ({ page }) => {
  await loginAdmin(page, "catalog@salamat.local");
  const stamp = new Date(Date.now() - 3600_000).toISOString();
  const csv = [
    "external_id,product_name,full_variant_name,brand,form,pharmacy_code,price_kzt,stock_quantity,updated_at",
    `E2E-1,Импортин,Импортин 10 мг №20 табл.,Тест Импорт,таблетки,SAL-01,1500,7,${stamp}`,
    `E2E-2,Импортин,Импортин 20 мг №20 табл.,Тест Импорт,таблетки,SAL-01,2500,3,${stamp}`,
    `E2E-3,Импортин,Импортин ошибка,Тест Импорт,таблетки,SAL-01,дорого,1,${stamp}`,
  ].join("\n");
  const upload = async () => {
    await page.goto("/admin/import");
    await page.setInputFiles("input[type=file]", { name: "e2e.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await page.getByLabel("Код источника").fill("e2e-src");
    await page.getByRole("button", { name: "Проверить файл" }).click();
    await page.waitForURL(/\/admin\/import\/c/);
  };
  await upload();
  await expect(page.locator("main")).toContainText("INVALID_PRICE");
  page.once("dialog", (d) => d.accept()); // confirmation: rejected rows will not be loaded
  await page.getByRole("button", { name: /^Применить/ }).click();
  await expect(page.locator("main")).toContainText("Добавлено SKU", { timeout: 20_000 }); // the page switches to the "applied" state
  expect(await db.productVariant.count({ where: { externalId: { in: ["E2E-1", "E2E-2"] } } })).toBe(2);
  expect(await db.productVariant.count({ where: { externalId: "E2E-3" } })).toBe(0);
  const report = await page.request.get(page.url().replace(/\/admin\/import\/(\w+)$/, "/api/admin/import/$1/report"));
  expect(await report.text()).toContain("INVALID_PRICE");

  await upload();
  await expect(page.getByText("Будет добавлено").locator("..")).toContainText("0");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: /^Применить/ }).click();
  await expect(page.locator("main")).toContainText("Добавлено SKU", { timeout: 20_000 }); // the page switches to the "applied" state
  expect(await db.productVariant.count({ where: { externalId: { in: ["E2E-1", "E2E-2"] } } })).toBe(2);
  // New products stay drafts until published after review.
  const p = await db.product.findFirstOrThrow({ where: { name: "Импортин" } });
  expect(p.publicationStatus).toBe("DRAFT");
});

test("customer data request: staff find requests by phone (not via the URL) and only a Super Admin erases them", async ({ page, browser }) => {
  const ph = await db.pharmacy.findUniqueOrThrow({ where: { code: "SAL-01" } });
  const publicId = `S-${String(Date.now()).slice(-4).replace(/[01]/g, "7")}-ERAS`;
  const order = await db.order.create({
    data: {
      publicId, idempotencyKey: crypto.randomUUID(), customerName: "Удаляемый Покупатель", customerPhone: "+77015550011", customerComment: "после 18:00",
      pharmacyId: ph.id, status: "PROCESSING", consentAt: new Date(), consentVersion: "e2e",
      items: { create: [{ nameSnapshot: "Тестовый товар", quantity: 1 }] }, notes: { create: [{ body: "перезвонить Удаляемому на 87015550011" }] },
    },
  });
  // An operator works with the request but has no erase button.
  const opCtx = await browser.newContext();
  const op = await opCtx.newPage();
  await loginAdmin(op, "operator@salamat.local");
  await op.goto(`/admin/orders/${order.id}`);
  await expect(op.locator("main")).toContainText("Удаляемый Покупатель");
  await expect(op.getByRole("button", { name: "Удалить данные покупателя" })).toHaveCount(0);
  await opCtx.close();

  await loginAdmin(page, "admin@salamat.local");
  await page.goto("/admin/orders");
  await page.getByText("найти заявки по телефону").click();
  await page.getByLabel("Телефон покупателя").fill("8 701 555 00 11");
  await page.getByRole("button", { name: "Найти" }).click();
  await expect(page.getByRole("link", { name: publicId })).toBeVisible();
  expect(page.url()).not.toContain("555");
  await page.getByRole("link", { name: publicId }).click();
  await page.getByLabel(/Номер и дата обращения/).fill("Обращение №5 от 07.12.2026");
  await page.getByLabel("Для подтверждения введите УДАЛИТЬ").fill("УДАЛИТЬ");
  await page.getByRole("button", { name: "Удалить данные покупателя" }).click();
  // The form disappears with the contacts; the request card says how they were removed.
  await expect(page.locator("main")).toContainText("обезличены");
  await expect(page.locator("main")).toContainText("по обращению покупателя");
  await expect(page.locator("main")).not.toContainText("Удаляемый Покупатель");
  const after = await db.order.findUniqueOrThrow({ where: { id: order.id }, include: { notes: true } });
  expect(after.status).toBe("CANCELLED");
  expect(after.customerPhone).toBe("—");
  expect(after.notes[0].body).not.toContain("5550011");
  const log = await db.auditLog.findFirstOrThrow({ where: { action: "order.erase", entityId: order.id } });
  expect(log.summary).toContain("Обращение №5");
  expect(JSON.stringify(log)).not.toContain("5550011");
});
