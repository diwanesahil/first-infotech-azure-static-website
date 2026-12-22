"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const { validateContact, buildEmail } = require("../src/lib/validate");
const { parseConnectionString, signRequest } = require("../src/lib/email");
const { handleContact, rateLimited, _hits } = require("../src/lib/handler");

const valid = () => ({
  name: "Asha Patel",
  email: "Asha@Example.com",
  phone: "+91 98765 43210",
  interest: "training",
  message: "I'd like to know about the next Azure batch.",
  consent: true,
  company_website: "",
  elapsedMs: 15000,
});

function fakeRequest(body, headers = {}) {
  const h = new Map(Object.entries({ "content-type": "application/json", host: "example.com", ...headers }));
  return { headers: { get: (k) => h.get(k.toLowerCase()) ?? null }, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) };
}

const env = {
  ACS_CONNECTION_STRING: `endpoint=https://demo.communication.azure.com/;accesskey=${Buffer.from("secret").toString("base64")}`,
  CONTACT_SENDER: "DoNotReply@demo.azurecomm.net",
  CONTACT_TO: "owner@example.com",
};
const quiet = { info() {}, warn() {}, error() {} };

test("valid submission is normalised", () => {
  const r = validateContact(valid());
  assert.equal(r.ok, true);
  assert.equal(r.data.email, "asha@example.com");
  assert.equal(r.data.interestLabel, "Training course");
});

test("missing and invalid fields are reported", () => {
  const r = validateContact({ name: "A", email: "nope", interest: "x", message: "short", consent: false, elapsedMs: 9000 });
  assert.equal(r.ok, false);
  assert.deepEqual(Object.keys(r.errors).sort(), ["consent", "email", "interest", "message", "name", "phone"]);
});

test("honeypot and too-fast submissions are silently treated as spam", () => {
  assert.equal(validateContact({ ...valid(), company_website: "http://spam" }).spam, true);
  assert.equal(validateContact({ ...valid(), elapsedMs: 300 }).spam, true);
});

test("control characters are stripped and email body is plain text", () => {
  const r = validateContact({ ...valid(), name: "Asha\r\nBcc: evil@x.com" });
  assert.equal(r.ok, true);
  assert.ok(!/[\r\n]/.test(r.data.name));
  const { subject, text } = buildEmail(r.data, { receivedAt: new Date("2026-01-01T00:00:00Z") });
  assert.ok(!/[\r\n]/.test(subject));
  assert.match(text, /Received:  2026-01-01T00:00:00.000Z/);
});

test("connection string parsing", () => {
  assert.deepEqual(parseConnectionString("endpoint=https://a.communication.azure.com/;accesskey=abc="), {
    endpoint: "https://a.communication.azure.com", accessKey: "abc=",
  });
  assert.equal(parseConnectionString(""), null);
  assert.equal(parseConnectionString("endpoint=x"), null);
});

test("ACS HMAC signature matches the documented scheme", () => {
  const key = Buffer.from("test-key").toString("base64");
  const body = '{"a":1}';
  const date = "Mon, 21 Dec 2026 10:00:00 GMT";
  const h = signRequest({ method: "POST", url: "https://x.communication.azure.com/emails:send?api-version=2023-03-31", body, accessKey: key, date });
  const hash = crypto.createHash("sha256").update(body).digest("base64");
  const sts = `POST\n/emails:send?api-version=2023-03-31\n${date};x.communication.azure.com;${hash}`;
  const sig = crypto.createHmac("sha256", Buffer.from(key, "base64")).update(sts).digest("base64");
  assert.equal(h["x-ms-content-sha256"], hash);
  assert.equal(h.Authorization, `HMAC-SHA256 SignedHeaders=x-ms-date;host;x-ms-content-sha256&Signature=${sig}`);
});

test("handler sends email through ACS and returns 200", async () => {
  let call;
  const fetchImpl = async (url, init) => { call = call || { url, init }; return { status: 202, ok: true, headers: { get: () => null } }; };
  const res = await handleContact(fakeRequest(valid()), { env: { ...env, AUTO_REPLY: "false" }, log: quiet, fetchImpl });
  assert.equal(res.status, 200);
  assert.match(call.url, /^https:\/\/demo\.communication\.azure\.com\/emails:send\?api-version=/);
  const payload = JSON.parse(call.init.body);
  assert.equal(payload.recipients.to[0].address, "owner@example.com");
  assert.equal(payload.replyTo[0].address, "asha@example.com");
  assert.match(call.init.headers.Authorization, /^HMAC-SHA256 /);
});

test("handler returns 400 with field errors for invalid input", async () => {
  const res = await handleContact(fakeRequest({ ...valid(), email: "bad" }), { env, log: quiet });
  assert.equal(res.status, 400);
  assert.ok(res.jsonBody.fields.email);
});

test("handler rejects wrong content type, bad JSON, oversize and cross-origin requests", async () => {
  assert.equal((await handleContact(fakeRequest(valid(), { "content-type": "text/plain" }), { env, log: quiet })).status, 415);
  assert.equal((await handleContact(fakeRequest("{oops"), { env, log: quiet })).status, 400);
  assert.equal((await handleContact(fakeRequest("x".repeat(20000)), { env, log: quiet })).status, 413);
  assert.equal((await handleContact(fakeRequest(valid(), { origin: "https://evil.example" }), { env, log: quiet })).status, 403);
});

test("handler returns 503 when email is not configured and 502 when ACS fails", async () => {
  assert.equal((await handleContact(fakeRequest(valid()), { env: {}, log: quiet })).status, 503);
  const failing = async () => ({ status: 401, ok: false, text: async () => "denied", headers: { get: () => null } });
  assert.equal((await handleContact(fakeRequest(valid()), { env, log: quiet, fetchImpl: failing })).status, 502);
});

test("rate limiting kicks in after 5 requests per window", () => {
  _hits.clear();
  const now = 1_000_000;
  for (let i = 0; i < 5; i++) assert.equal(rateLimited("1.2.3.4", now + i), false);
  assert.equal(rateLimited("1.2.3.4", now + 10), true);
  assert.equal(rateLimited("5.6.7.8", now + 10), false);
});

// ---------------------------------------------------------------- origin check
const { isAllowedOrigin } = require("../src/lib/handler");
const hdrs = (o = {}) => { const m = new Map(Object.entries(o)); return { get: (k) => m.get(k.toLowerCase()) ?? null }; };

test("origin check accepts the production domains even when Host is Azure's internal host", async () => {
  const fetchImpl = async () => ({ status: 202, ok: true, headers: { get: () => null } });
  for (const origin of ["https://www.dkglobalinfotech.com", "https://dkglobalinfotech.com"]) {
    const res = await handleContact(fakeRequest(valid(), { origin, host: "internal-func-host.azurewebsites.net" }), { env, log: quiet, fetchImpl });
    assert.equal(res.status, 200, origin);
  }
});

test("origin check accepts this Static Web App's default and preview hostnames", () => {
  for (const origin of [
    "https://calm-glacier-0b9511c0f.2.azurestaticapps.net",
    "https://calm-glacier-0b9511c0f-8.eastus2.2.azurestaticapps.net",
  ]) assert.equal(isAllowedOrigin(origin, hdrs({ host: "x" })), true, origin);
});

test("origin check accepts a host the platform reports for the request", () => {
  assert.equal(isAllowedOrigin("https://new.example.com", hdrs({ "x-ms-original-url": "https://new.example.com/api/contact" })), true);
  assert.equal(isAllowedOrigin("https://new.example.com", hdrs({ "x-forwarded-host": "new.example.com" })), true);
  assert.equal(isAllowedOrigin("https://new.example.com", hdrs({ host: "new.example.com" })), true);
});

test("origin check accepts hosts from the ALLOWED_ORIGINS setting", () => {
  assert.equal(isAllowedOrigin("https://partner.example.org", hdrs(), { ALLOWED_ORIGINS: "https://partner.example.org, other.example" }), true);
});

test("origin check rejects other sites and look-alike hostnames", () => {
  for (const origin of [
    "https://evil.example",
    "https://www.dkglobalinfotech.com.evil.com",
    "https://evildkglobalinfotech.com",
    "https://calm-glacier-0b9511c0f.evil.net",
    "https://xcalm-glacier-0b9511c0f.2.azurestaticapps.net",
    "https://someone-else.2.azurestaticapps.net",
    "http://localhost:4280",
    "not a url",
  ]) assert.equal(isAllowedOrigin(origin, hdrs({ host: "internal-func-host" })), false, origin);
});

test("rejected origin returns 403 with a diagnostic code", async () => {
  const res = await handleContact(fakeRequest(valid(), { origin: "https://evil.example" }), { env, log: quiet });
  assert.equal(res.status, 403);
  assert.equal(res.jsonBody.code, "origin_not_allowed");
});


// ---------------------------------------------------------------- auto-reply
const { buildAutoReply, safeFirstName } = require("../src/lib/validate");
const { _autoReplies, autoReplyEnabled } = require("../src/lib/handler");

function recorder(statusFor = () => 202) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const payload = JSON.parse(init.body);
    calls.push(payload);
    const status = statusFor(payload, calls.length);
    return { status, ok: status < 300, text: async () => "x", headers: { get: () => null } };
  };
  return { calls, fetchImpl };
}

test("visitor gets a confirmation email after the owner notification", async () => {
  _autoReplies.clear();
  const { calls, fetchImpl } = recorder();
  const res = await handleContact(fakeRequest(valid()), { env, log: quiet, fetchImpl });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].recipients.to[0].address, "owner@example.com");
  const reply = calls[1];
  assert.equal(reply.recipients.to[0].address, "asha@example.com");
  assert.equal(reply.replyTo[0].address, "owner@example.com");
  assert.match(reply.content.subject, /received your enquiry/);
  assert.match(reply.content.plainText, /^Hi Asha,/);
  assert.match(reply.content.plainText, /Training course/);
});

test("confirmation never repeats the visitor's message", async () => {
  _autoReplies.clear();
  const { calls, fetchImpl } = recorder();
  const message = "BUY CHEAP STUFF at http://spam.example now!!!";
  await handleContact(fakeRequest({ ...valid(), message }), { env, log: quiet, fetchImpl });
  assert.ok(!calls[1].content.plainText.includes("spam.example"));
  assert.ok(calls[0].content.plainText.includes("spam.example")); // owner still sees it
});

test("greeting only uses names that look like names", () => {
  assert.equal(safeFirstName("Asha Patel"), "Asha");
  assert.equal(safeFirstName("José"), "José");
  assert.equal(safeFirstName("http://spam.example"), "");
  assert.equal(safeFirstName("<b>x</b>"), "");
  const { text } = buildAutoReply({ name: "www.spam.example", interestLabel: "Training course" });
  assert.match(text, /^Hi there,/);
  assert.ok(!text.includes("spam.example"));
});

test("AUTO_REPLY=false turns the confirmation off", async () => {
  _autoReplies.clear();
  assert.equal(autoReplyEnabled({}), true);
  for (const v of ["false", "off", "0", "No"]) assert.equal(autoReplyEnabled({ AUTO_REPLY: v }), false, v);
  const { calls, fetchImpl } = recorder();
  await handleContact(fakeRequest(valid()), { env: { ...env, AUTO_REPLY: "false" }, log: quiet, fetchImpl });
  assert.equal(calls.length, 1);
});

test("a failed confirmation does not fail the enquiry", async () => {
  _autoReplies.clear();
  const { calls, fetchImpl } = recorder((_p, n) => (n === 2 ? 500 : 202));
  const res = await handleContact(fakeRequest(valid()), { env, log: quiet, fetchImpl });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);
});

test("no confirmation if the owner notification failed", async () => {
  _autoReplies.clear();
  const { calls, fetchImpl } = recorder(() => 401);
  const res = await handleContact(fakeRequest(valid()), { env, log: quiet, fetchImpl });
  assert.equal(res.status, 502);
  assert.equal(calls.length, 1);
});

test("one address gets at most 3 confirmations a day", async () => {
  _autoReplies.clear();
  _hits.clear();
  const { calls, fetchImpl } = recorder();
  for (let i = 0; i < 5; i++) await handleContact(fakeRequest(valid()), { env, log: quiet, fetchImpl });
  const confirmations = calls.filter((c) => c.recipients.to[0].address === "asha@example.com");
  assert.equal(confirmations.length, 3);
});

test("CONTACT_REPLY_TO overrides the reply address", async () => {
  _autoReplies.clear();
  const { calls, fetchImpl } = recorder();
  await handleContact(fakeRequest(valid()), { env: { ...env, CONTACT_REPLY_TO: "hello@example.com" }, log: quiet, fetchImpl });
  assert.equal(calls[1].replyTo[0].address, "hello@example.com");
  assert.match(calls[1].content.plainText, /from hello@example\.com/);
});


// ---------------------------------------------------------------- mobile number (required)
test("mobile number is required", () => {
  for (const phone of [undefined, "", "   "]) {
    const r = validateContact({ ...valid(), phone });
    assert.equal(r.ok, false);
    assert.ok(r.errors.phone, `phone=${JSON.stringify(phone)}`);
  }
});

test("accepts Indian and international mobile formats", () => {
  for (const phone of ["9876543210", "98765 43210", "+91 98765 43210", "+919876543210", "091-98765-43210", "+1 (415) 555-2671", "+44 7911 123456"]) {
    assert.equal(validateContact({ ...valid(), phone }).ok, true, phone);
  }
});

test("rejects numbers that are too short, too long or contain letters", () => {
  for (const phone of ["12345", "987654321", "1234567890123456", "98765abcde", "call me", "++919876543210", "9876543210 ext 2"]) {
    assert.ok(validateContact({ ...valid(), phone }).errors?.phone, phone);
  }
});

test("owner notification shows the mobile number", () => {
  const r = validateContact(valid());
  assert.match(buildEmail(r.data).text, /Mobile:    \+91 98765 43210/);
});
