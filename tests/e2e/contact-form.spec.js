// @ts-check
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const site = JSON.parse(fs.readFileSync(path.join(__dirname, "../../src/site.json"), "utf8"));

/** Fill the form with valid values. */
async function fillValid(page) {
  await page.getByLabel("Full name").fill("Asha Patel");
  await page.getByLabel("Email address").fill("asha@example.com");
  await page.getByLabel("Mobile number").fill("+91 98765 43210");
  await page.getByLabel("I'm interested in").selectOption("training");
  await page.getByLabel("How can we help?").fill("I'd like to know about the next Azure batch.");
  await page.getByRole("checkbox").check();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/contact/");
});

test("submitting an empty form shows an error for each required field", async ({ page }) => {
  let apiCalled = false;
  await page.route("**/api/contact", (route) => { apiCalled = true; return route.abort(); });

  await page.getByRole("button", { name: /Send message/ }).click();

  await expect(page.locator("#form-status")).toHaveText("Please fix the highlighted fields.");
  await expect(page.locator("#name-error")).toHaveText("Please enter your name.");
  await expect(page.locator("#email-error")).toContainText("valid email address");
  await expect(page.locator("#phone-error")).toContainText("valid mobile number");
  await expect(page.locator("#interest-error")).toHaveText("Please choose what you're interested in.");
  await expect(page.locator("#message-error")).toContainText("at least 10 characters");
  await expect(page.locator("#consent-error")).toContainText("confirm you agree");
  await expect(page.getByLabel("Full name")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Full name")).toBeFocused();
  expect(apiCalled).toBe(false);
});

test("invalid email is rejected in the browser", async ({ page }) => {
  await fillValid(page);
  await page.getByLabel("Email address").fill("not-an-email");
  await page.getByRole("button", { name: /Send message/ }).click();
  await expect(page.locator("#email-error")).toContainText("valid email address");
  await expect(page.locator("#name-error")).toBeHidden();
});

test("valid submission posts JSON to /api/contact and shows success", async ({ page }) => {
  let body;
  await page.route("**/api/contact", async (route) => {
    body = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });

  await fillValid(page);
  await page.getByRole("button", { name: /Send message/ }).click();

  await expect(page.locator("#form-status")).toContainText("your message has been sent");
  await expect(page.locator("#form-status")).toHaveClass(/is-success/);
  expect(body).toMatchObject({
    name: "Asha Patel", email: "asha@example.com", interest: "training", consent: true, company_website: "",
  });
  expect(typeof body.elapsedMs).toBe("number");
  await expect(page.getByLabel("Full name")).toHaveValue(""); // form resets after success
});

test("server-side field errors are shown next to the field", async ({ page }) => {
  await page.route("**/api/contact", (route) => route.fulfill({
    status: 400, contentType: "application/json",
    body: JSON.stringify({ error: "Please check the form and try again.", fields: { email: "Please enter a valid email address." } }),
  }));
  await fillValid(page);
  await page.getByRole("button", { name: /Send message/ }).click();
  await expect(page.locator("#email-error")).toHaveText("Please enter a valid email address.");
  await expect(page.locator("#form-status")).toHaveText("Please check the form and try again.");
});

test("when the API is unavailable, visitors are given the email address instead", async ({ page }) => {
  // The local test server returns 503 for /api/*, like production before email is configured.
  await fillValid(page);
  await page.getByRole("button", { name: /Send message/ }).click();
  await expect(page.locator("#form-status")).toHaveClass(/is-error/);
  await expect(page.locator("#form-status")).toContainText("(Error 503)");
  if (site.contact.email) {
    await expect(page.locator("#form-status")).toContainText(site.contact.email);
  }
  await expect(page.getByRole("button", { name: /Send message/ })).toBeEnabled();
  await expect(page.getByLabel("Full name")).toHaveValue("Asha Patel"); // nothing the visitor typed is lost
});

test("rate-limit response shows a friendly message", async ({ page }) => {
  await page.route("**/api/contact", (route) => route.fulfill({
    status: 429, contentType: "application/json", body: JSON.stringify({ error: "Too many messages. Please try again later." }),
  }));
  await fillValid(page);
  await page.getByRole("button", { name: /Send message/ }).click();
  await expect(page.locator("#form-status")).toHaveText("Too many messages. Please try again later.");
});

test("course enquiry links pre-fill the topic and message", async ({ page }) => {
  const course = site.courses[0];
  await page.goto(`/training/${course.slug}/`);
  await page.locator(".summary-card").getByRole("link", { name: /Enquire now/ }).click();
  await expect(page).toHaveURL(/\/contact\/\?topic=training/);
  await expect(page.getByLabel("I'm interested in")).toHaveValue("training");
  await expect(page.getByLabel("How can we help?")).toHaveValue(new RegExp(course.title.split(" ")[0]));
});

test("honeypot spam-trap field is off-screen and skipped by keyboard and screen readers", async ({ page }) => {
  const trap = page.locator("#company_website");
  await expect(trap).toHaveAttribute("tabindex", "-1");
  await expect(page.locator(".hp-field")).toHaveAttribute("aria-hidden", "true");
  const box = await trap.boundingBox();
  expect(box === null || box.x + box.width <= 0).toBe(true);
});

test("mobile number is required and must have 10 to 15 digits", async ({ page }) => {
  let apiCalled = false;
  await page.route("**/api/contact", (route) => { apiCalled = true; return route.abort(); });
  await fillValid(page);
  const mobile = page.getByLabel("Mobile number");
  await expect(mobile).toHaveAttribute("required", "");

  for (const bad of ["", "12345", "98765abcde"]) {
    await mobile.fill(bad);
    await page.getByRole("button", { name: /Send message/ }).click();
    await expect(page.locator("#phone-error"), `value "${bad}"`).toContainText("valid mobile number");
    await expect(mobile).toHaveAttribute("aria-invalid", "true");
  }
  expect(apiCalled).toBe(false);

  await mobile.fill("98765 43210");
  await page.getByRole("button", { name: /Send message/ }).click();
  await expect(page.locator("#phone-error")).toBeHidden();
});
