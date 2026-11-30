import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { loginAdmin } from "./helpers";

const KEY = "salamat_low_vision_v1";
const toggle = (page: Page) => page.locator("header button[aria-pressed]:visible").first();
const rootSize = (page: Page) => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
const stored = (page: Page) => page.evaluate((k) => localStorage.getItem(k), KEY);

test.describe("low-vision mode", () => {
  test("toggles repeatedly, shows the state by icon and label, and returns to the normal view", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    const btn = toggle(page);
    await expect(btn).toHaveAttribute("aria-pressed", "false");
    await expect(btn).toHaveAccessibleName("Включить режим для слабовидящих");
    await expect(btn).toHaveAttribute("title", "Включить режим для слабовидящих");
    const box = (await btn.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    const eyeOpen = () => btn.locator("svg").evaluate((e) => e.hasAttribute("data-open"));
    expect(await eyeOpen()).toBe(false);
    expect(await rootSize(page)).toBe(16);

    for (let i = 0; i < 3; i++) {
      await btn.click();
      await expect(btn).toHaveAttribute("aria-pressed", "true");
      await expect(btn).toHaveAccessibleName("Выключить режим для слабовидящих");
      await expect(page.locator("html")).toHaveAttribute("data-low-vision", "on");
      expect(await rootSize(page)).toBeGreaterThan(16);
      expect(await eyeOpen()).toBe(true);
      expect(await stored(page)).toBe("1");

      await btn.click();
      await expect(btn).toHaveAttribute("aria-pressed", "false");
      await expect(page.locator("html")).not.toHaveAttribute("data-low-vision", /.*/);
      expect(await rootSize(page)).toBe(16);
      expect(await eyeOpen()).toBe(false);
      expect(await stored(page)).toBeNull();
    }
  });

  test("works from the keyboard", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    const btn = toggle(page);
    await btn.focus();
    await page.keyboard.press("Enter");
    await expect(btn).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Space");
    await expect(btn).toHaveAttribute("aria-pressed", "false");
  });

  test("stays on after navigation, reload and a language switch, with translated labels", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    await toggle(page).click();

    await page.locator("header a[href='/pharmacies']:visible").first().click();
    await page.waitForURL(/\/pharmacies/);
    await expect(page.locator("html")).toHaveAttribute("data-low-vision", "on");

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("data-low-vision", "on");
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("link", { name: "English" }).first().click();
    await page.waitForURL(/\/en\/pharmacies/);
    await expect(page.locator("html")).toHaveAttribute("data-low-vision", "on");
    await expect(toggle(page)).toHaveAccessibleName("Turn off low-vision mode");

    await page.getByRole("link", { name: "Қазақша" }).first().click();
    await page.waitForURL(/\/kk\/pharmacies/);
    await expect(page.locator("html")).toHaveAttribute("data-low-vision", "on");
    await expect(toggle(page)).toHaveAccessibleName("Көру қабілеті төмен адамдарға арналған режимді өшіру");
    await toggle(page).click();
    await expect(toggle(page)).toHaveAccessibleName("Көру қабілеті төмен адамдарға арналған режимді қосу");
    await page.goto("/en", { waitUntil: "networkidle" });
    await expect(toggle(page)).toHaveAccessibleName("Turn on low-vision mode");
  });

  test("the site keeps working when browser storage is blocked", async ({ browser }) => {
    const context = await browser.newContext();
    await context.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new Error("blocked");
        },
      });
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/", { waitUntil: "networkidle" });
    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("html")).toHaveAttribute("data-low-vision", "on");
    expect(errors).toEqual([]);
    await context.close();
  });

  test("first paint is already enlarged after a reload (no flash of the normal size)", async ({ page }) => {
    await page.addInitScript((k) => localStorage.setItem(k, "1"), KEY);
    await page.goto("/", { waitUntil: "commit" });
    await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute("data-low-vision"))).toBe("on");
  });

  for (const path of ["/", "/catalog", "/product/paratsetamol-demo-farma", "/cart", "/pharmacies", "/kk/catalog", "/en/cart", "/admin/login"]) {
    test(`no sideways scroll or clipped text at 320 px on ${path}`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await page.addInitScript((k) => localStorage.setItem(k, "1"), KEY);
      await page.goto(path, { waitUntil: "networkidle" });
      const wide = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const scroller = (el: Element) => {
          for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX)) return true;
          return false;
        };
        return [...document.querySelectorAll("body *")]
          .filter((el) => {
            const s = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return s.display !== "none" && r.width > 0 && s.position !== "fixed" && (r.right > vw + 1 || r.left < -1) && !scroller(el) && !el.closest("[inert]");
          })
          .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)}`);
      });
      expect(wide).toEqual([]);
    });
  }

  for (const path of ["/", "/catalog", "/product/paratsetamol-demo-farma?sku=paratsetamol-500-mg-20-tabl", "/cart", "/checkout", "/pharmacies", "/kk", "/en/catalog", "/admin/login"]) {
    test(`a11y: no WCAG 2.1 AA violations in low-vision mode on ${path}`, async ({ page }) => {
      await page.addInitScript((k) => localStorage.setItem(k, "1"), KEY);
      await page.goto(path, { waitUntil: "networkidle" });
      await expect(page.locator("html")).toHaveAttribute("data-low-vision", "on");
      const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).exclude("iframe[src^='https://yandex.kz/map-widget/']").analyze();
      expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    });
  }

  test("admin panel: the eye button enlarges the forms and the mode persists between admin pages", async ({ page }) => {
    await loginAdmin(page, "admin@salamat.local");
    const btn = toggle(page);
    await expect(btn).toHaveAccessibleName("Включить режим для слабовидящих");
    await btn.click();
    await expect(btn).toHaveAttribute("aria-pressed", "true");
    expect(await rootSize(page)).toBeGreaterThan(16);
    await page.goto("/admin/settings", { waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("data-low-vision", "on");
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  });
});
