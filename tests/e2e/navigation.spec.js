// @ts-check
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const site = JSON.parse(fs.readFileSync(path.join(__dirname, "../../src/site.json"), "utf8"));

test.describe("desktop navigation", () => {
  test.skip(({ isMobile }) => isMobile, "desktop only");

  for (const item of site.nav) {
    test(`header link "${item.label}" opens ${item.href} and is marked current`, async ({ page }) => {
      await page.goto("/");
      const nav = page.getByRole("navigation", { name: "Main" });
      await nav.getByRole("link", { name: item.label, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${item.href}$`));
      await expect(nav.getByRole("link", { name: item.label, exact: true })).toHaveAttribute("aria-current", "page");
    });
  }

  test("menu button is hidden and header CTA goes to contact", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Open menu" })).toBeHidden();
    await page.locator(".header-cta").click();
    await expect(page).toHaveURL(/\/contact\/$/);
  });

  test("logo returns to the home page", async ({ page }) => {
    await page.goto("/about/");
    await page.locator("header .brand").click();
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe("mobile navigation", () => {
  test.skip(({ isMobile }) => !isMobile, "mobile only");

  test("menu opens, lists every link, and closes with the close button", async ({ page }) => {
    await page.goto("/");
    const toggle = page.locator(".nav-toggle");
    const nav = page.getByRole("navigation", { name: "Main" });

    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(nav.getByRole("link", { name: "Services", exact: true })).toBeHidden();

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(toggle).toHaveAccessibleName("Close menu");
    for (const item of site.nav) {
      await expect(nav.getByRole("link", { name: item.label, exact: true })).toBeVisible();
    }
    // The open panel must cover the page below the header, not be clipped.
    const box = await nav.boundingBox();
    const viewport = page.viewportSize();
    expect(box && viewport && box.height).toBeGreaterThan((viewport?.height || 0) * 0.6);

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(nav.getByRole("link", { name: "Services", exact: true })).toBeHidden();
  });

  test("Escape closes the menu and returns focus to the button", async ({ page }) => {
    await page.goto("/");
    const toggle = page.locator(".nav-toggle");
    await toggle.click();
    await page.keyboard.press("Escape");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle).toBeFocused();
  });

  test("choosing a link navigates and closes the menu", async ({ page }) => {
    await page.goto("/");
    await page.locator(".nav-toggle").click();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Training", exact: true }).click();
    await expect(page).toHaveURL(/\/training\/$/);
    await expect(page.locator(".nav-toggle")).toHaveAttribute("aria-expanded", "false");
  });

  test("page has no horizontal scrolling", async ({ page }) => {
    for (const p of ["/", "/services/", "/training/complete-azure-devops-program/", "/contact/"]) {
      await page.goto(p);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `horizontal overflow on ${p}`).toBeLessThanOrEqual(0);
    }
  });
});
