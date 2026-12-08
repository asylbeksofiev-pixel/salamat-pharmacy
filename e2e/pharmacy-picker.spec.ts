// The pharmacy dialog: automatic showing once an hour, the "your pharmacy" card, the two ways to choose (branches /
// by my address), map, keyboard, phone screen, unavailable storage, closed pharmacy, the pharmacy that goes with the
// order, and the three languages. These tests start from an empty browser (no saved choice, the dialog never shown);
// every other spec starts as a visitor who saw it a moment ago (see playwright.config.ts).
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { PRODUCT, db, resetLimits } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });

const KEY = "salamat_pharmacy_prompt_at";
const MIN = 60_000;
const TITLE = "Выберите аптеку";
const dialogOf = (page: Page) => page.getByRole("dialog", { name: TITLE });
const currentCard = (page: Page) => page.getByRole("dialog", { name: "Аптека для заказа" });

async function pharmacyCookie(page: Page) {
  return (await page.context().cookies()).find((c) => c.name === "salamat_pharmacy")?.value;
}

/** Pretend the dialog last opened by itself `minutes` ago, before the first page loads (not again on reloads). */
async function lastShownAgo(page: Page, minutes: number) {
  await page.addInitScript(
    ([key, at]) => {
      if (sessionStorage.getItem("__seeded")) return;
      sessionStorage.setItem("__seeded", "1");
      localStorage.setItem(key, String(at));
    },
    [KEY, Date.now() - minutes * MIN] as const,
  );
}

/** Mark a branch in the dialog, then confirm with the one main button. */
async function choose(dialog: Locator, address: RegExp) {
  await dialog.locator("li[data-pharmacy-id]", { hasText: address }).getByRole("button").click();
  await dialog.getByRole("button", { name: "Выбрать эту аптеку", exact: true }).click();
}

/** A stand-in for the Yandex JavaScript API v3: it draws the markers the page hands over and records where it is centred. */
async function stubYandexMaps(page: Page) {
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
}

const noDialogFor = async (page: Page, ms = 1500) => {
  await page.waitForTimeout(ms);
  await expect(page.getByRole("dialog")).toHaveCount(0);
};

test.beforeEach(async () => {
  await resetLimits();
});

test("first visit: a compact dialog opens by itself, nothing is requested from the browser or from Yandex", async ({ page }) => {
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
  const before = Date.now();
  await page.goto("/");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Найдите удобный филиал для получения заказа");
  await expect(dialog.getByRole("tab", { name: "Выбрать аптеку" })).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByRole("tab", { name: "По моему адресу" })).toHaveAttribute("aria-selected", "false");
  // One list of branches, a map on request, one main button that waits for a choice.
  await expect(dialog.getByRole("list", { name: "Аптеки SALAMAT" }).locator("> li")).toHaveCount(17);
  await expect(dialog.getByRole("button", { name: "Выбрать на карте" })).toBeVisible();
  const confirm = dialog.getByRole("button", { name: "Выбрать эту аптеку", exact: true });
  await expect(confirm).toHaveCount(1);
  await expect(confirm).toBeDisabled();
  await expect(dialog).toContainText("Отметьте аптеку в списке");
  // No long instructions on screen: the details are behind the info button.
  const details = dialog.getByText("наличие подтверждается отдельно");
  await expect(details).toBeHidden();
  await dialog.getByRole("button", { name: "Подробнее о выборе аптеки" }).click();
  await expect(details).toBeVisible();
  await expect(dialog).toContainText("по прямой, а не по дорогам");
  await page.waitForLoadState("networkidle");
  expect(await page.evaluate(() => (window as unknown as { __geo: number }).__geo)).toBe(0);
  expect(external).toEqual([]);
  // The time of this automatic show is kept, apart from the pharmacy cookie.
  const at = Number(await page.evaluate((k) => localStorage.getItem(k), KEY));
  expect(at).toBeGreaterThanOrEqual(before);
  expect(await pharmacyCookie(page)).toBeUndefined();
  const a11y = await new AxeBuilder({ page }).include("dialog[open]").analyze();
  expect(a11y.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
});

test("closing without a choice: no dialog for an hour across pages and reloads; the header chip opens it at once", async ({ page }) => {
  await page.goto("/");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe("");
  expect(await pharmacyCookie(page)).toBeUndefined();
  await page.goto("/catalog");
  await noDialogFor(page);
  await page.reload();
  await noDialogFor(page);
  await page.locator("header").getByRole("link", { name: /Аптеки/ }).first().click().catch(() => undefined);
  await noDialogFor(page);
  // The way back: the pharmacy chip in the header, no waiting.
  await page.locator("header").getByRole("button", { name: /Выбрать аптеку/ }).first().click();
  await expect(dialogOf(page)).toBeVisible();
});

test("revisit after 10 minutes: no dialog; after 61 minutes: it opens again and the hour restarts", async ({ page, context }) => {
  await lastShownAgo(page, 10);
  await page.goto("/catalog");
  await noDialogFor(page, 2000);

  const later = await context.newPage();
  await lastShownAgo(later, 61);
  const before = Date.now();
  await later.goto("/catalog");
  await expect(dialogOf(later)).toBeVisible();
  const at = Number(await later.evaluate((k) => localStorage.getItem(k), KEY));
  expect(at).toBeGreaterThanOrEqual(before);
  await later.getByRole("dialog").getByRole("button", { name: "Закрыть" }).click();
  await expect(later.getByRole("dialog")).toHaveCount(0);
  await later.reload();
  await noDialogFor(later);
});

test("pharmacy already chosen: an hour later a short 'your pharmacy' card, Continue keeps it, Change opens the picker", async ({ page }) => {
  await page.goto("/");
  await choose(dialogOf(page), /Майлина/);
  await expect(page.locator("header")).toContainText("Майлина");
  const id = await pharmacyCookie(page);
  expect(id).toBeTruthy();
  // Within the hour nothing opens.
  await page.reload();
  await noDialogFor(page);

  // 61 minutes later.
  await page.evaluate(([k, at]) => localStorage.setItem(k, String(at)), [KEY, Date.now() - 61 * MIN] as const);
  await page.reload();
  const card = currentCard(page);
  await expect(card).toBeVisible();
  await expect(card).toContainText("Ваша аптека: ");
  await expect(card).toContainText("Майлина");
  await card.getByRole("button", { name: "Продолжить" }).click();
  await expect(card).toHaveCount(0);
  expect(await pharmacyCookie(page)).toBe(id);
  await expect(page.locator("header")).toContainText("Майлина");
  await page.reload();
  await noDialogFor(page);

  // Another hour: "Change pharmacy" switches to the full picker; the choice stays until a new one is confirmed.
  await page.evaluate(([k, at]) => localStorage.setItem(k, String(at)), [KEY, Date.now() - 61 * MIN] as const);
  await page.reload();
  await currentCard(page).getByRole("button", { name: "Изменить аптеку" }).click();
  const picker = dialogOf(page);
  await expect(picker).toBeVisible();
  await expect(picker.locator("li[data-pharmacy-id][data-active]")).toContainText("Майлина");
  await expect(picker.getByRole("button", { name: "Выбрана", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await pharmacyCookie(page)).toBe(id);
});

test("by my address: nearest by distance, mark one, confirm; remembered; the address is not kept", async ({ page }) => {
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
  await dialog.getByRole("tab", { name: "По моему адресу" }).click();
  await dialog.getByLabel("Введите ваш адрес").fill(typed);
  await dialog.getByRole("button", { name: "Найти ближайшие" }).click();
  const items = dialog.getByRole("list", { name: "Ближайшие аптеки" }).locator("> li");
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText(rows[2].addressRu);
  await expect(items.first()).toContainText("400 м по прямой");
  await expect(items.first()).toContainText("Ближайшая по расстоянию");
  await expect(items.nth(1)).toContainText("2,6 км по прямой");
  await expect(dialog).not.toContainText(/по дороге|минут/);
  expect(sentBody).toContain("Кенесары");
  // Nothing is chosen until the visitor marks a result.
  const confirm = dialog.getByRole("button", { name: "Выбрать эту аптеку", exact: true });
  await expect(confirm).toBeDisabled();
  await items.first().getByRole("button").click();
  await expect(items.first().getByRole("button")).toHaveAttribute("aria-pressed", "true");
  await expect(dialog).toContainText("Отмечена: " + rows[2].addressRu);
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("header")).toContainText(rows[2].addressRu);
  expect(await pharmacyCookie(page)).toBe(rows[2].id);
  await page.reload();
  await expect(page.locator("header")).toContainText(rows[2].addressRu);
  await page.goto(PRODUCT);
  await expect(page.locator("header")).toContainText(rows[2].addressRu);
  await noDialogFor(page);
  // The typed address is not saved anywhere in the browser.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie);
  expect(stored).not.toContain("секретный");
  expect(stored).not.toContain("Кенесары");
});

test("address problems: several matches, outside the area, nothing found, service error — the branch list still works", async ({ page }) => {
  await page.goto("/");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("tab", { name: "По моему адресу" }).click();
  const field = dialog.getByLabel("Введите ваш адрес");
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
  // The list of branches is one tap away and works.
  await dialog.getByRole("tab", { name: "Выбрать аптеку" }).click();
  await choose(dialog, /Мәңгілік Ел, д\. 24/);
  await expect(page.locator("header")).toContainText("Мәңгілік Ел, д. 24");
});

test("map: nothing from Yandex before 'Show map'; a marked card is shown on the map", async ({ page }) => {
  // Without the JavaScript API script (blocked here) the keyless widget is the fallback and the list keeps working.
  await page.route("https://api-maps.yandex.ru/**", (route) => route.abort());
  const external: string[] = [];
  page.on("request", (r) => {
    if (/yandex|yastatic/.test(new URL(r.url()).hostname)) external.push(r.url());
  });
  await page.goto("/");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Выбрать на карте" }).click();
  await expect(dialog.getByRole("button", { name: "Скрыть карту" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("button", { name: "Показать карту" })).toBeVisible();
  await expect(dialog).toContainText("Яндекс получает ваш IP-адрес");
  await expect(dialog.locator("iframe")).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  expect(external).toEqual([]);
  await dialog.getByRole("button", { name: "Показать карту" }).click();
  await expect(dialog.locator("iframe[title*='Яндекс']")).toHaveAttribute("src", /^https:\/\/yandex\.kz\/map-widget\/v1\//);
  await dialog.locator("li[data-pharmacy-id]", { hasText: /Мәңгілік Ел, д\. 24/ }).getByRole("button").click();
  await expect(dialog).toContainText("На карте: пр. Мәңгілік Ел, д. 24");
  await expect(dialog.locator("iframe[title*='Яндекс']")).toHaveAttribute("src", /[?&]z=16/);
  await expect(dialog).toContainText("Отмечена: пр. Мәңгілік Ел, д. 24");
  await dialog.getByRole("button", { name: "Выбрать эту аптеку", exact: true }).click();
  await expect(page.locator("header")).toContainText("Мәңгілік Ел, д. 24");
});

test("map failure: the list keeps working", async ({ page }) => {
  await page.route("https://api-maps.yandex.ru/**", (route) => route.abort());
  await page.route("https://yandex.kz/**", (route) => route.abort());
  await page.goto("/");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Выбрать на карте" }).click();
  await dialog.getByRole("button", { name: "Показать карту" }).click();
  await expect(dialog.getByRole("list", { name: "Аптеки SALAMAT" }).locator("> li")).toHaveCount(17);
  await choose(dialog, /Мәңгілік Ел, д\. 24/);
  await expect(page.locator("header")).toContainText("Мәңгілік Ел, д. 24");
});

test("interactive map: markers and cards are linked both ways", async ({ page }) => {
  await stubYandexMaps(page);

  await page.goto("/");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Выбрать на карте" }).click();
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
  // Card → marker and map position.
  await dialog.locator("li[data-pharmacy-id]", { hasText: /Нажимеденова/ }).getByRole("button").click();
  await expect(dialog.locator(`button.sal-pin[data-active="true"]`)).toHaveAttribute("aria-label", /Нажимеденова/);
  const calls = await page.evaluate(() => (window as unknown as { __calls: [string, { center?: number[]; zoom?: number }][] }).__calls);
  const last = calls.filter((c) => c[0] === "update").at(-1)!;
  expect(last[1].zoom).toBe(15);
  expect(last[1].center).toHaveLength(2);
});

test("address found by the Yandex geocoder can be shown on the Yandex map with the nearest branches", async ({ page }) => {
  const rows = await db.pharmacy.findMany({ where: { isActive: true, latitude: { not: null } }, select: { id: true, addressRu: true }, orderBy: { code: "asc" }, take: 2 });
  await stubYandexMaps(page);
  await page.route("**/api/pharmacy/nearest", (route) =>
    route.fulfill({ json: { point: { lat: 51.1, lng: 71.4 }, label: "Астана, Кенесары 40", provider: "yandex", results: [{ id: rows[1].id, km: 0.4 }, { id: rows[0].id, km: 2.6 }] } }),
  );
  await page.goto("/");
  const dialog = dialogOf(page);
  await dialog.getByRole("tab", { name: "По моему адресу" }).click();
  await expect(dialog.getByRole("button", { name: "Выбрать на карте" })).toHaveCount(0);
  await dialog.getByLabel("Введите ваш адрес").fill("Кенесары 40");
  await dialog.getByRole("button", { name: "Найти ближайшие" }).click();
  await dialog.getByRole("button", { name: "Выбрать на карте" }).click();
  await dialog.getByRole("button", { name: "Показать карту" }).click();
  await expect(dialog.locator("button.sal-pin")).toHaveCount(2);
  await expect(dialog.locator(".sal-pin-origin")).toHaveCount(1);
  // The address field and the main button stay usable with the map open.
  await expect(dialog.getByLabel("Введите ваш адрес")).toBeVisible();
  await dialog.locator(`button.sal-pin[aria-label*="${rows[1].addressRu}"]`).click();
  await dialog.getByRole("button", { name: "Выбрать эту аптеку", exact: true }).click();
  await expect(page.locator("header")).toContainText(rows[1].addressRu);
});

test("keyboard: tabs with arrows, Escape closes the info first, then the dialog; focus returns to the header chip", async ({ page }) => {
  await lastShownAgo(page, 10);
  await page.goto("/catalog");
  const chip = page.locator("header").getByRole("button", { name: /Выбрать аптеку/ }).first();
  await chip.focus();
  await page.keyboard.press("Space");
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("dialog[open]"))).toBe(true);
  }
  await dialog.getByRole("tab", { name: "Выбрать аптеку" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("tab", { name: "По моему адресу" })).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByRole("tab", { name: "По моему адресу" })).toBeFocused();
  await expect(dialog.getByLabel("Введите ваш адрес")).toBeVisible();
  await page.keyboard.press("Home");
  await expect(dialog.getByRole("tab", { name: "Выбрать аптеку" })).toHaveAttribute("aria-selected", "true");
  // Mark a branch with the keyboard.
  await dialog.locator("li[data-pharmacy-id]", { hasText: /Майлина/ }).getByRole("button").focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toContainText("Отмечена: ");
  await expect(dialog.getByRole("button", { name: "Выбрать эту аптеку", exact: true })).toBeEnabled();
  const info = dialog.getByRole("button", { name: "Подробнее о выборе аптеки" });
  await info.focus();
  await page.keyboard.press("Enter");
  await expect(info).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(info).toHaveAttribute("aria-expanded", "false");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(chip).toBeFocused();
  expect(await pharmacyCookie(page)).toBeUndefined();
});

test("never pops up while the visitor is typing: it waits until the field is left", async ({ page }) => {
  await lastShownAgo(page, 61);
  // The header search gets focus as soon as the page is parsed, before the dialog's timer.
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => document.querySelector<HTMLInputElement>("header input")?.focus());
  });
  await page.goto("/catalog");
  await page.keyboard.type("парацетамол");
  await noDialogFor(page, 2500);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(dialogOf(page)).toBeVisible({ timeout: 5000 });
});

test("cart and checkout pages never open it by themselves", async ({ page }) => {
  await lastShownAgo(page, 61);
  await page.goto("/cart");
  await noDialogFor(page);
  await page.goto("/checkout");
  await noDialogFor(page);
});

test("phone screen: the dialog fits, lists scroll inside, the main button stays visible, the map covers nothing", async ({ page }) => {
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
  const confirm = dialog.getByRole("button", { name: "Выбрать эту аптеку", exact: true });
  await expect(confirm).toBeInViewport();
  await expect(dialog.getByRole("heading", { name: TITLE })).toBeInViewport();
  await expect(dialog.getByRole("tab", { name: "По моему адресу" })).toBeInViewport();
  const body = dialog.locator("div.overflow-y-auto");
  expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await body.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(confirm).toBeInViewport();
  // With the map open the main button is still on screen and not covered.
  await body.evaluate((el) => el.scrollTo(0, 0));
  await dialog.getByRole("button", { name: "Выбрать на карте" }).click();
  await expect(confirm).toBeInViewport();
  // By address: the field and the button are on screen.
  await dialog.getByRole("tab", { name: "По моему адресу" }).click();
  await expect(dialog.getByLabel("Введите ваш адрес")).toBeInViewport();
  await expect(confirm).toBeInViewport();
  const covered = await confirm.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !(top && el.contains(top));
  });
  expect(covered).toBe(false);
  await dialog.getByRole("button", { name: "Закрыть" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe("hidden");
});

test("phone screen: the 'your pharmacy' card fits with both buttons", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/");
  await choose(dialogOf(page), /Майлина/);
  await expect(page.locator("header")).toContainText("Майлина");
  await page.evaluate(([k, at]) => localStorage.setItem(k, String(at)), [KEY, Date.now() - 61 * MIN] as const);
  await page.reload();
  const card = currentCard(page);
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  await expect(card.getByRole("button", { name: "Продолжить" })).toBeInViewport();
  await expect(card.getByRole("button", { name: "Изменить аптеку" })).toBeInViewport();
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
  await noDialogFor(page);
  await page.locator("header").getByRole("button", { name: /Выбрать аптеку/ }).first().click();
  await choose(dialogOf(page), /Мәңгілік Ел, д\. 24/);
  await expect(page.locator("header")).toContainText("Мәңгілік Ел, д. 24");
  expect(await pharmacyCookie(page)).toBeTruthy();
  await page.reload();
  await expect(page.locator("header")).toContainText("Мәңгілік Ел, д. 24");
  expect(errors).toEqual([]);
});

test("change the pharmacy later from a product page", async ({ page }) => {
  await page.goto(PRODUCT);
  await choose(dialogOf(page), /Асфендиярова/);
  await expect(page.locator("header")).toContainText("Асфендиярова");
  await page.getByRole("button", { name: "Сменить аптеку" }).first().click();
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("li[data-pharmacy-id]", { hasText: "Асфендиярова" })).toContainText("Выбрана");
  await expect(dialog.getByRole("button", { name: "Выбрана", exact: true })).toBeDisabled();
  await choose(dialog, /Майлина/);
  await expect(page.locator("header")).toContainText("Майлина");
});

test("order: the chosen pharmacy goes with the request and is checked by the server; a closed one is offered again", async ({ page, request, context }) => {
  const ph = await db.pharmacy.findUniqueOrThrow({ where: { code: "SAL-01" } });
  await page.goto(`${PRODUCT}?sku=paratsetamol-500-mg-10-tabl`);
  await choose(dialogOf(page), /Асфендиярова/);
  await expect(page.locator("header")).toContainText("Асфендиярова");
  await page.getByRole("region", { name: "Цена в аптеке" }).getByRole("button", { name: "В корзину" }).click();
  // Even when the hour is over, checkout is not interrupted.
  await page.evaluate(([k, at]) => localStorage.setItem(k, String(at)), [KEY, Date.now() - 61 * MIN] as const);
  await page.goto("/checkout");
  await expect(page.locator("main")).toContainText("Асфендиярова");
  await page.getByLabel("Имя").fill("Айгерим Пикер");
  await page.getByLabel("Телефон").fill("87011234567");
  await page.locator("input[name=consent]").check();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Заказать" }).click();
  await page.waitForURL(/\/order\/success\//);
  const saved = await db.order.findFirstOrThrow({ where: { customerName: "Айгерим Пикер" } });
  expect(saved.pharmacyId).toBe(ph.id);
  await noDialogFor(page);

  // The server refuses a pharmacy that is closed or does not exist, whatever the browser sends.
  const body = { idempotencyKey: crypto.randomUUID(), fulfillment: "PICKUP", name: "Тест", phone: "+77017654321", consent: true, locale: "ru", items: [{ variantId: "x", quantity: 1 }] };
  const unknown = await request.post("/api/orders", { data: { ...body, pharmacyId: "no-such-pharmacy" } });
  expect(unknown.status()).toBe(400);
  await db.pharmacy.update({ where: { id: ph.id }, data: { isActive: false } });
  try {
    const closed = await request.post("/api/orders", { data: { ...body, idempotencyKey: crypto.randomUUID(), pharmacyId: ph.id } });
    expect(closed.status()).toBe(400);
    // A visitor who still holds the closed pharmacy is asked to choose another one when the dialog is due.
    await context.addCookies([{ name: "salamat_pharmacy", value: ph.id, url: "http://localhost:3100" }]);
    await page.evaluate(([k, at]) => localStorage.setItem(k, String(at)), [KEY, Date.now() - 61 * MIN] as const);
    await page.goto("/catalog");
    const stale = page.getByRole("dialog", { name: "Выбранная аптека больше недоступна" });
    await expect(stale).toBeVisible();
    await expect(stale).toContainText("закрыта или убрана из списка");
    await expect(stale.locator("li[data-pharmacy-id]", { hasText: "Асфендиярова" })).toHaveCount(0);
    await choose(stale, /Майлина/);
    await expect(page.locator("header")).toContainText("Майлина");
  } finally {
    await db.pharmacy.update({ where: { id: ph.id }, data: { isActive: true } });
  }
});

test("Kazakh and English texts", async ({ page }) => {
  await page.goto("/kk");
  const kk = page.getByRole("dialog", { name: "Дәріхананы таңдаңыз" });
  await expect(kk).toBeVisible();
  await expect(kk).toContainText("Тапсырысты алуға ыңғайлы филиалды табыңыз");
  await expect(kk.getByRole("tab", { name: "Дәріхана таңдау" })).toBeVisible();
  await kk.getByRole("tab", { name: "Менің мекенжайым бойынша" }).click();
  await expect(kk.getByLabel("Мекенжайыңызды енгізіңіз")).toBeVisible();
  await expect(kk.getByRole("button", { name: "Осы дәріхананы таңдау", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.evaluate((k) => localStorage.removeItem(k), KEY);
  await page.goto("/en");
  const en = page.getByRole("dialog", { name: "Choose a pharmacy" });
  await expect(en).toBeVisible();
  await expect(en).toContainText("Find a convenient branch to collect your order");
  await expect(en.getByRole("tab", { name: "By my address" })).toBeVisible();
  await en.getByRole("tab", { name: "By my address" }).click();
  await expect(en.getByLabel("Enter your address")).toBeVisible();
  await expect(en.getByRole("button", { name: "Find nearest" })).toBeVisible();
  await expect(en.getByRole("button", { name: "Choose this pharmacy", exact: true })).toBeVisible();
});
