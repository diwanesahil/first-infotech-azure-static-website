// @ts-check
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const site = JSON.parse(fs.readFileSync(path.join(__dirname, "../../src/site.json"), "utf8"));

// Every page listed in the built sitemap, as a path ("/", "/services/", ...).
const sitemap = fs.readFileSync(path.join(__dirname, "../../public/sitemap.xml"), "utf8");
const PAGES = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);

test("sitemap lists every page, including all courses", () => {
  expect(PAGES).toContain("/");
  for (const p of ["/services/", "/cloud-ai/", "/training/", "/internships/", "/about/", "/contact/", "/privacy/", "/terms/"]) {
    expect(PAGES).toContain(p);
  }
  for (const c of site.courses) expect(PAGES).toContain(`/training/${c.slug}/`);
});

for (const pagePath of PAGES) {
  test(`page ${pagePath} loads cleanly with correct structure`, async ({ page }) => {
    const problems = [];
    page.on("console", (msg) => { if (msg.type() === "error") problems.push(`console: ${msg.text()}`); });
    page.on("pageerror", (err) => problems.push(`script error: ${err.message}`));
    page.on("response", (res) => { if (res.status() >= 400) problems.push(`HTTP ${res.status()} ${res.url()}`); });

    const response = await page.goto(pagePath, { waitUntil: "networkidle" });
    expect(response?.status()).toBe(200);

    await expect(page).toHaveTitle(new RegExp(site.name));
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /.{50,}/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `${site.url}${pagePath}`);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", /og-image\.png/);
    await expect(page.locator("header .brand-name")).toHaveText(site.name);
    await expect(page.locator("header .brand-tag")).toHaveText(site.tagline);
    await expect(page.locator("main#main")).toBeVisible();
    await expect(page.locator("footer")).toContainText(site.name);

    // Every image on the page actually rendered.
    const broken = await page.$$eval("img", (imgs) => imgs.filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.src));
    expect(broken, "broken images").toEqual([]);

    expect(problems, "console errors or failed requests").toEqual([]);
  });
}

test("unknown URL shows the custom 404 page with status 404", async ({ page }) => {
  const response = await page.goto("/this-page-does-not-exist/");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("We couldn't find that page");
  await page.getByRole("link", { name: /Back to home/ }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("course pages show the fee from site.json and link to an enquiry", async ({ page }) => {
  for (const course of site.courses) {
    await page.goto(`/training/${course.slug}/`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(course.title);
    const fee = Number(course.price).toLocaleString("en-IN");
    await expect(page.locator(".summary-card .price")).toContainText(fee);
    await expect(page.locator(".modules li")).toHaveCount(course.modules.length);
    const enquire = page.locator(".summary-card").getByRole("link", { name: /Enquire now/ });
    await expect(enquire).toHaveAttribute("href", /\/contact\/\?topic=training/);
  }
});

test("training page lists every course card", async ({ page }) => {
  await page.goto("/training/");
  for (const course of site.courses) {
    await expect(page.locator("#courses").getByRole("link", { name: course.title })).toBeVisible();
  }
});

test("FAQ items expand and collapse", async ({ page }) => {
  await page.goto("/");
  const first = page.locator(".faq details").first();
  await expect(first).not.toHaveAttribute("open", "");
  await first.locator("summary").click();
  await expect(first).toHaveAttribute("open", "");
  await expect(first.locator(".faq-body")).toBeVisible();
  await first.locator("summary").click();
  await expect(first).not.toHaveAttribute("open", "");
});

test("skip link moves focus to the main content", async ({ page, isMobile }) => {
  test.skip(isMobile, "keyboard navigation is a desktop concern");
  await page.goto("/");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main$/);
});

test("contact details from site.json are shown", async ({ page }) => {
  await page.goto("/contact/");
  if (site.contact.email) {
    await expect(page.locator(".contact-list").getByRole("link", { name: site.contact.email })).toHaveAttribute("href", `mailto:${site.contact.email}`);
  }
  await expect(page.locator("footer")).toContainText(site.contact.country);
});
