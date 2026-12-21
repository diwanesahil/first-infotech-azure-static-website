"use strict";

/**
 * Framework-independent contact handler, so it can be unit tested without the
 * Azure Functions runtime. src/functions/contact.js adapts it to Azure Functions.
 */
const { validateContact, buildEmail } = require("./validate");
const { parseConnectionString, sendEmail } = require("./email");

const MAX_BODY_BYTES = 10 * 1024;
const RATE_LIMIT = { windowMs: 10 * 60 * 1000, max: 5 };
const hits = new Map(); // best-effort, per-instance rate limiting

function rateLimited(key, now = Date.now()) {
  if (!key) return false;
  const recent = (hits.get(key) || []).filter((t) => now - t < RATE_LIMIT.windowMs);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) hits.clear(); // keep memory bounded
  return recent.length > RATE_LIMIT.max;
}

function json(status, body) {
  return {
    status,
    jsonBody: body,
    headers: { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" },
  };
}

/**
 * @param {{ headers: {get(name:string): string|null}, text(): Promise<string> }} request
 * @param {{ env?: object, log?: object, fetchImpl?: typeof fetch }} deps
 */
async function handleContact(request, { env = process.env, log = console, fetchImpl } = {}) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return json(415, { error: "Content-Type must be application/json." });
  }

  // Same-origin check: browsers always send Origin on cross-site POSTs.
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  if (origin && host) {
    try {
      if (new URL(origin).host !== host) return json(403, { error: "Forbidden." });
    } catch {
      return json(403, { error: "Forbidden." });
    }
  }

  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return json(413, { error: "Request too large." });

  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return json(400, { error: "Invalid JSON." });
  }

  const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim().replace(/:\d+$/, "");
  if (rateLimited(ip)) return json(429, { error: "Too many messages. Please try again later." });

  const result = validateContact(input);
  if (!result.ok) return json(400, { error: "Please check the form and try again.", fields: result.errors });
  if (result.spam) {
    log.warn && log.warn("contact: submission discarded by spam checks");
    return json(200, { ok: true });
  }

  const connection = parseConnectionString(env.ACS_CONNECTION_STRING);
  const sender = env.CONTACT_SENDER;
  const to = (env.CONTACT_TO || "").split(/[;,]/).map((s) => s.trim()).filter(Boolean);
  if (!connection || !sender || to.length === 0) {
    log.error && log.error("contact: email is not configured (ACS_CONNECTION_STRING, CONTACT_SENDER, CONTACT_TO)");
    return json(503, { error: "The contact form is temporarily unavailable." });
  }

  const { subject, text } = buildEmail(result.data);
  try {
    await sendEmail({
      connection, sender, to, subject, text,
      replyTo: result.data.email, replyToName: result.data.name,
      ...(fetchImpl ? { fetchImpl } : {}),
    });
  } catch (err) {
    log.error && log.error(`contact: send failed: ${err.message} ${err.detail || ""}`);
    return json(502, { error: "We couldn't send your message. Please try again shortly." });
  }

  log.info && log.info(`contact: enquiry sent (interest=${result.data.interest})`);
  return json(200, { ok: true });
}

module.exports = { handleContact, rateLimited, _hits: hits, MAX_BODY_BYTES };
