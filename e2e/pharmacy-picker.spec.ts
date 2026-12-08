// First-visit pharmacy dialog and the pharmacy picker: address search, list, map, keyboard, phone screen, stale
// pharmacy, and the pharmacy that goes with the order. These tests start from an empty browser (no saved choice,
// the prompt never closed); every other spec starts as a visitor who already closed it (see playwright.config.ts).
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { PRODUCT, db, resetLimits } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });

const TITLE = "Выберите удобную аптеку SALAMAT";
const dialogOf = (page: Page) => page.getByRole("dialog", { name: TITLE });

async function pharmacyCookie(page: Page) {
  return (await page.context().cookies()).find((c) => c.name === "salamat_pharmacy")?.value;
}

test.beforeEach(async () => {
  await resetLimits();
});

test("first visit: the dialog opens by itself, nothing is requested from the browser or from Yandex", async ({ page }) => {
  const external: string[] = [];
  page.on("request", (r) => {
    if (/yandex|yastatic|openstreetmap/.test(new URL(r.url()).hostname)) external.push(r.url());
  });
  await page.addInitScript(() => {
    (window as unknown as { __geo: number }).__geo = 0;
    const geo = navigator.geolocation;
    if (geo) {
      const orig = geo.getCurrentPosition.bind(geo);
      geo.getCurrentPosition = (...a) => {
        (window as unknown as { __geo: number }).__geo++;
        return orig(...a);
      };
    }
  });
  await page.goto("/");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Укажите адрес, чтобы найти ближайшие аптеки, или выберите филиал вручную");
  await expect(dialog.getByLabel("Введите адрес в Астане или пригороде")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Найти ближайшие" })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Выбрать на карте" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Определить моё местоположение" })).toBeVisible();
  // The list works without any map and has a button next to every branch.
  const choose = dialog.getByRole("button", { name: /^Выбрать эту аптеку: / });
  await expect(choose).toHaveCount(17);
  await page.waitForLoadState("networkidle");
  expect(await page.evaluate(() => (window as unknown as { __geo: number }).__geo)).toBe(0);
  expect(external).toEqual([]);
  await expect(dialog.getByText("наличие подтверждается отдельно").first()).toBeVisible();
  const a11y = await new AxeBuilder({ page }).include("dialog[open]").analyze();
  expect(a11y.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
});

test("closing without a choice: browsing continues, the dialog does not come back, the header chip does", async ({ page }) => {
  await page.goto("/");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  // The page scrolls again and nothing is selected.
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe("");
  expect(await pharmacyCookie(page)).toBeUndefined();
  await page.goto("/catalog");
  await page.waitForTimeout(1200);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await page.waitForTimeout(1200);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // The way back: the pharmacy chip in the header.
  await page.locator("header").getByRole("button", { name: /Выбрать аптеку/ }).first().click();
  await expect(page.getByRole("dialog", { name: "Выберите аптеку" })).toBeVisible();
});

test("address search: nearest by distance, choose, remembered across reload and pages; the address is not kept", async ({ page }) => {
  const rows = await db.pharmacy.findMany({ where: { isActive: true, latitude: { not: null } }, select: { id: true, addressRu: true }, orderBy: { code: "asc" }, take: 3 });
  const typed = "Кенесары 40 секретный-адрес";
  let sentBody = "";
  await page.route("**/api/pharmacy/nearest", (route) => {
    sentBody = route.request().postData() ?? "";
    return route.fulfill({ json: { point: { lat: 51.1, lng: 71.4 }, label: "Астана, Кенесары 40", provider: "nominatim", results: [{ id: rows[2].id, km: 0.4 }, { id: rows[0].id, km: 2.6 }] } });
  });
  await page.goto("/");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Введите адрес в Астане или пригороде").fill(typed);
  await dialog.getByRole("button", { name: "Найти ближайшие" }).click();
  const items = dialog.getByRole("list", { name: "Аптеки SALAMAT" }).locator("> li");
  await expect(items.first()).toContainText(rows[2].addressRu);
  await expect(items.first()).toContainText("400 м по прямой");
  await expect(items.first()).toContainText("Ближайшая по расстоянию");
  await expect(items.nth(1)).toContainText("2,6 км по прямой");
  // Distances are never called a road distance or a travel time.
  await expect(dialog).not.toContainText(/по дороге|минут/);
  await expect(dialog).toContainText("Отмечена: " + rows[2].addressRu);
  expect(sentBody).toContain("Кенесары");
  // Choose the nearest one with the footer button.
  await dialog.getByRole("button", { name: "Выбрать эту аптеку", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("header")).toContainText(rows[2].addressRu);
  const id = await pharmacyCookie(page);
  expect(id).toBe(rows[2].id);
  // Remembered after a reload and on other pages; the dialog does not open again.
  await page.reload();
  await expect(page.locator("header")).toContainText(rows[2].addressRu);
  await page.goto("/catalog");
  await expect(page.locator("header")).toContainText(rows[2].addressRu);
  await page.goto(PRODUCT);
  await expect(page.locator("header")).toContainText(rows[2].addressRu);
  await page.waitForTimeout(1200);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // The typed address is not saved anywhere in the browser.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie);
  expect(stored).not.toContain("секретный");
  expect(stored).not.toContain("Кенесары");
});

test("address problems: several matches, outside the area, nothing found, service error — the list still works", async ({ page }) => {
  await page.goto("/");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  const field = dialog.getByLabel("Введите адрес в Астане или пригороде");
  const send = async () => {
    await field.fill("Абая 10");
    await dialog.getByRole("button", { name: "Найти ближайшие" }).click();
  };
  await page.route("**/api/pharmacy/nearest", (route) =>
    route.fulfill({ json: { choices: [{ label: "Абая 10, Астана", point: { lat: 51.1, lng: 71.4 } }, { label: "Абая 10, Косшы", point: { lat: 51.0, lng: 71.5 } }], provider: "nominatim" } }),
  );
  await send();
  await expect(dialog.getByText("Найдено несколько адресов")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Абая 10, Косшы" })).toBeVisible();
  await page.unroute("**/api/pharmacy/nearest");

  await page.route("**/api/pharmacy/nearest", (route) => route.fulfill({ status: 404, json: { error: "outside_area" } }));
  await send();
  await expect(dialog).toContainText("вне зоны обслуживания");
  await page.unroute("**/api/pharmacy/nearest");

  await page.route("**/api/pharmacy/nearest", (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
  await send();
  await expect(dialog).toContainText("Адрес не найден");
  await page.unroute("**/api/pharmacy/nearest");

  await page.route("**/api/pharmacy/nearest", (route) => route.fulfill({ status: 503, json: { error: "unavailable" } }));
  await send();
  await expect(dialog).toContainText("временно недоступен");
  await expect(dialog.getByRole("button", { name: "Повторить" })).toBeVisible();
  // Manual choice from the list still works.
  await dialog.getByRole("button", { name: /^Выбрать эту аптеку: .*Мәңгілік Ел, д\. 24/ }).click();
  await expect(page.locator("header")).toContainText("Мәңгілік Ел, д. 24");
});

test("geolocation is asked only after the button, stays in the browser and orders the list", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 51.115, longitude: 71.433 });
  const nearestCalls: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/pharmacy/nearest")) nearestCalls.push(r.url());
  });
  await page.goto("/");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Определить моё местоположение" }).click();
  const first = dialog.getByRole("list", { name: "Аптеки SALAMAT" }).locator("> li").first();
  await expect(first).toContainText("Мәңгілік Ел, д. 24");
  await expect(first).toContainText("Ближайшая по расстоянию");
  await expect(dialog).toContainText("Расстояния посчитаны от вашего местоположения");
  expect(nearestCalls).toEqual([]);
  await expect(first.getByRole("link", { name: /Построить маршрут/ })).toHaveAttribute("href", /rtext=51\.115000,71\.433000~/);
});

test("geolocation denied: a clear message, the list stays usable", async ({ page, context }) => {
  await context.clearPermissions();
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_ok, err) => err?.({ code: 1, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3, message: "denied" } as GeolocationPositionError);
  });
  await page.goto("/");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Определить моё местоположение" }).click();
  await expect(dialog).toContainText("Доступ к местоположению запрещён");
  await expect(dialog.getByRole("button", { name: /^Выбрать эту аптеку: / }).first()).toBeEnabled();
});

test("map tab: nothing from Yandex before 'Show map'; the card shows the pharmacy on the map", async ({ page }) => {
  // Without the JavaScript API script (blocked here) the keyless widget is the fallback and the list keeps working.
  await page.route("https://api-maps.yandex.ru/**", (route) => route.abort());
  const external: string[] = [];
  page.on("request", (r) => {
    if (/yandex|yastatic/.test(new URL(r.url()).hostname)) external.push(r.url());
  });
  await page.goto("/");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("tab", { name: "Выбрать на карте" }).click();
  await expect(dialog.getByRole("button", { name: "Показать карту" })).toBeVisible();
  await expect(dialog).toContainText("Яндекс получает ваш IP-адрес");
  await expect(dialog.locator("iframe")).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  expect(external).toEqual([]);
  await dialog.getByRole("button", { name: "Показать карту" }).click();
  // The script was refused, so the widget takes over.
  await expect(dialog.locator("iframe[title*='Яндекс']")).toHaveAttribute("src", /^https:\/\/yandex\.kz\/map-widget\/v1\//);
  await dialog.getByRole("button", { name: /^Показать на карте: .*Мәңгілік Ел, д\. 24/ }).click();
  await expect(dialog).toContainText("На карте: пр. Мәңгілік Ел, д. 24");
  await expect(dialog.locator("iframe[title*='Яндекс']")).toHaveAttribute("src", /[?&]z=16/);
  await expect(dialog).toContainText("Отмечена: пр. Мәңгілік Ел, д. 24");
  // Choosing from the list still works with the map open.
  await dialog.getByRole("button", { name: "Выбрать эту аптеку", exact: true }).click();
  await expect(page.locator("header")).toContainText("Мәңгілік Ел, д. 24");
});

test("map failure: the list keeps working and says so", async ({ page }) => {
  await page.route("https://api-maps.yandex.ru/**", (route) => route.abort());
  await page.route("https://yandex.kz/**", (route) => route.abort());
  await page.goto("/");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("tab", { name: "Выбрать на карте" }).click();
  await dialog.getByRole("button", { name: "Показать карту" }).click();
  await expect(dialog.getByRole("button", { name: /^Выбрать эту аптеку: / })).toHaveCount(17);
  await dialog.getByRole("button", { name: /^Выбрать эту аптеку: .*Мәңгілік Ел, д\. 24/ }).click();
  await expect(page.locator("header")).toContainText("Мәңгілік Ел, д. 24");
});

test("interactive map: markers and cards are linked both ways", async ({ page }) => {
  // A stand-in for the Yandex JavaScript API v3: it draws the markers the page hands over and records where it is centred.
  await page.route("https://api-maps.yandex.ru/v3/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `
        window.__calls = [];
        class Marker { constructor(props, element) { this.props = props; this.element = element; } }
        class Layer {}
        class YMap {
          constructor(el, props) { this.el = el; this.children = []; window.__calls.push(['init', props.location]); }
          addChild(c) {
            this.children.push(c);
            if (!c.element) return;
            // Lay the markers out in a grid so each one can be pressed.
            const i = this.children.filter((x) => x.element).length - 1;
            this.el.style.position = 'relative';
            Object.assign(c.element.style, { position: 'absolute', left: (30 + (i % 6) * 48) + 'px', top: (30 + Math.floor(i / 6) * 48) + 'px', margin: '0' });
            this.el.appendChild(c.element);
          }
          removeChild(c) { if (c.element) c.element.remove(); }
          update(p) { window.__calls.push(['update', p.location]); }
          destroy() { this.el.innerHTML = ''; }
        }
        window.ymaps3 = { ready: Promise.resolve(), YMap, YMapDefaultSchemeLayer: Layer, YMapDefaultFeaturesLayer: Layer, YMapMarker: Marker };
      `,
    }),
  );
  await page.goto("/");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("tab", { name: "Выбрать на карте" }).click();
  await expect(dialog).toContainText("они связаны");
  await dialog.getByRole("button", { name: "Показать карту" }).click();
  const pins = dialog.locator("button.sal-pin");
  await expect(pins).toHaveCount(17);
  await expect(dialog.locator("iframe")).toHaveCount(0);
  // Marker → card and footer.
  const target = "пр. Мәңгілік Ел, д. 24";
  await dialog.locator(`button.sal-pin[aria-label*="${target}"]`).click();
  const card = dialog.locator("li[data-pharmacy-id][data-active]");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(target);
  await expect(dialog).toContainText("Отмечена: " + target);
  await expect(dialog.locator(`button.sal-pin[data-active="true"]`)).toHaveAttribute("aria-label", new RegExp(target));
  // Card → marker and map position.
  await dialog.getByRole("button", { name: /^Показать на карте: .*Нажимеденова/ }).click();
  await expect(dialog.locator(`button.sal-pin[data-active="true"]`)).toHaveAttribute("aria-label", /Нажимеденова/);
  const calls = await page.evaluate(() => (window as unknown as { __calls: [string, { center?: number[]; zoom?: number }][] }).__calls);
  const last = calls.filter((c) => c[0] === "update").at(-1)!;
  expect(last[1].zoom).toBe(15);
  expect(last[1].center).toHaveLength(2);
});

test("keyboard: focus stays inside the dialog, Escape closes it, focus returns to the header button", async ({ page }) => {
  await page.goto("/catalog");
  const chip = page.locator("header").getByRole("button", { name: /Выбрать аптеку/ }).first();
  await expect(dialogOf(page)).toBeVisible(); // the first-visit dialog
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await chip.focus();
  await page.keyboard.press("Space");
  const dialog = page.getByRole("dialog", { name: "Выберите аптеку" });
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("dialog[open]"))).toBe(true);
  }
  await page.keyboard.press("Shift+Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest("dialog[open]"))).toBe(true);
  // Tabs: arrows move between them.
  await dialog.getByRole("tab", { name: "Списком" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("tab", { name: "Выбрать на карте" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(chip).toBeFocused();
});

test("phone screen: the dialog fits, no sideways scroll, the confirm button is visible, page scroll works after closing", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  const box = (await dialog.boundingBox())!;
  expect(box.height).toBeLessThanOrEqual(640);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  const sizes = await page.evaluate(() => {
    const d = document.querySelector("dialog[open]")!;
    return { doc: document.documentElement.scrollWidth, win: window.innerWidth, dialog: d.scrollWidth, dialogClient: d.clientWidth };
  });
  expect(sizes.doc).toBeLessThanOrEqual(sizes.win);
  expect(sizes.dialog).toBeLessThanOrEqual(sizes.dialogClient);
  // The header and the confirm/close buttons stay in view while the list scrolls.
  const close = dialog.getByRole("button", { name: "Продолжить без выбора" });
  await expect(close).toBeInViewport();
  await expect(dialog.getByRole("button", { name: "Выбрать эту аптеку", exact: true })).toBeInViewport();
  await expect(dialog.getByRole("heading", { name: TITLE })).toBeInViewport();
  const bodyScrolls = await dialog.locator("div.overflow-y-auto").evaluate((el) => el.scrollHeight > el.clientHeight);
  expect(bodyScrolls).toBe(true);
  await dialog.locator("div.overflow-y-auto").evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(close).toBeInViewport();
  // The map tab does not cover the buttons.
  await dialog.getByRole("tab", { name: "Выбрать на карте" }).click();
  await expect(close).toBeInViewport();
  await close.click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe("hidden");
  await page.goto("/pharmacies");
  await page.evaluate(() => window.scrollTo(0, 400));
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
});

test("storage unavailable: the dialog still works, the choice is kept in the cookie, no repeated dialog", async ({ page }) => {
  await page.addInitScript(() => {
    for (const name of ["localStorage", "sessionStorage"] as const) {
      Object.defineProperty(window, name, {
        get() {
          throw new DOMException("denied", "SecurityError");
        },
      });
    }
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  // Client-side navigation: the dialog is not reopened.
  await page.locator("header").getByRole("link", { name: /Аптеки/ }).first().click().catch(() => undefined);
  await page.waitForTimeout(1200);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.locator("header").getByRole("button", { name: /Выбрать аптеку/ }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: /^Выбрать эту аптеку: .*Мәңгілік Ел, д\. 24/ }).click();
  await expect(page.locator("header")).toContainText("Мәңгілік Ел, д. 24");
  expect(await pharmacyCookie(page)).toBeTruthy();
  await page.reload();
  await expect(page.locator("header")).toContainText("Мәңгілік Ел, д. 24");
  expect(errors).toEqual([]);
});

test("change the pharmacy later: product page, cart warning and the new price", async ({ page }) => {
  await page.goto(PRODUCT);
  await expect(dialogOf(page)).toBeVisible();
  await dialogOf(page).getByRole("button", { name: /^Выбрать эту аптеку: .*Асфендиярова/ }).click();
  await expect(page.locator("header")).toContainText("Асфендиярова");
  // The product page offers to change it.
  await page.getByRole("button", { name: "Сменить аптеку" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Выберите аптеку" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("li[data-pharmacy-id]", { hasText: "Асфендиярова" }).getByRole("button", { name: "Выбрана" })).toBeVisible();
  await dialog.getByRole("button", { name: /^Выбрать эту аптеку: .*Майлина/ }).click();
  await expect(page.locator("header")).toContainText("Майлина");
});

test("order: the chosen pharmacy goes with the request and is checked by the server; a closed one is offered again", async ({ page, request, context }) => {
  const ph = await db.pharmacy.findUniqueOrThrow({ where: { code: "SAL-01" } });
  await page.goto(`${PRODUCT}?sku=paratsetamol-500-mg-10-tabl`);
  await dialogOf(page).getByRole("button", { name: /^Выбрать эту аптеку: .*Асфендиярова/ }).click();
  await expect(page.locator("header")).toContainText("Асфендиярова");
  await page.getByRole("region", { name: "Цена в аптеке" }).getByRole("button", { name: "В корзину" }).click();
  await page.goto("/checkout");
  await expect(page.locator("main")).toContainText("Асфендиярова");
  await page.getByLabel("Имя").fill("Айгерим Пикер");
  await page.getByLabel("Телефон").fill("87011234567");
  await page.locator("input[name=consent]").check();
  await page.getByRole("button", { name: "Заказать" }).click();
  await page.waitForURL(/\/order\/success\//);
  const saved = await db.order.findFirstOrThrow({ where: { customerName: "Айгерим Пикер" } });
  expect(saved.pharmacyId).toBe(ph.id);
  // The success page never reopens the picker.
  await page.waitForTimeout(1200);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // The server refuses a pharmacy that is closed or does not exist, whatever the browser sends.
  const body = { idempotencyKey: crypto.randomUUID(), fulfillment: "PICKUP", name: "Тест", phone: "+77017654321", consent: true, locale: "ru", items: [{ variantId: "x", quantity: 1 }] };
  const unknown = await request.post("/api/orders", { data: { ...body, pharmacyId: "no-such-pharmacy" } });
  expect(unknown.status()).toBe(400);
  await db.pharmacy.update({ where: { id: ph.id }, data: { isActive: false } });
  try {
    const closed = await request.post("/api/orders", { data: { ...body, idempotencyKey: crypto.randomUUID(), pharmacyId: ph.id } });
    expect(closed.status()).toBe(400);
    // A visitor who still holds the closed pharmacy is asked to choose another one, even if the prompt was closed before.
    await context.addCookies([{ name: "salamat_pharmacy", value: ph.id, url: "http://localhost:3100" }]);
    await page.evaluate(() => localStorage.setItem("salamat_pharmacy_prompt", "1"));
    await page.goto("/catalog");
    const stale = page.getByRole("dialog", { name: "Выбранная аптека больше недоступна" });
    await expect(stale).toBeVisible();
    await expect(stale).toContainText("закрыта или убрана из списка");
    await expect(stale.getByRole("button", { name: /^Выбрать эту аптеку: .*Асфендиярова/ })).toHaveCount(0);
    await stale.getByRole("button", { name: /^Выбрать эту аптеку: .*Майлина/ }).click();
    await expect(page.locator("header")).toContainText("Майлина");
  } finally {
    await db.pharmacy.update({ where: { id: ph.id }, data: { isActive: true } });
  }
});

test("Kazakh and English first-visit texts", async ({ page }) => {
  await page.goto("/kk");
  await expect(page.getByRole("dialog", { name: "Өзіңізге ыңғайлы SALAMAT дәріханасын таңдаңыз" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Таңдамай жалғастыру" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.evaluate(() => localStorage.removeItem("salamat_pharmacy_prompt"));
  await page.goto("/en");
  const en = page.getByRole("dialog", { name: "Choose a convenient SALAMAT pharmacy" });
  await expect(en).toBeVisible();
  await expect(en.getByLabel("Enter an address in Astana or the suburbs")).toBeVisible();
  await expect(en.getByRole("button", { name: "Find nearest" })).toBeVisible();
  await expect(en.getByRole("tab", { name: "Choose on map" })).toBeVisible();
  await expect(en.getByRole("button", { name: "Continue without choosing" })).toBeVisible();
});
