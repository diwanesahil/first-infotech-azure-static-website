"use strict";

/**
 * Framework-independent contact handler, so it can be unit tested without the
 * Azure Functions runtime. src/functions/contact.js adapts it to Azure Functions.
 */
const { validateContact, buildEmail, buildAutoReply } = require("./validate");
const { parseConnectionString, sendEmail } = require("./email");

const MAX_BODY_BYTES = 10 * 1024;
const RATE_LIMIT = { windowMs: 10 * 60 * 1000, max: 5 };
const hits = new Map(); // best-effort, per-instance rate limiting
const AUTO_REPLY_LIMIT = { windowMs: 24 * 60 * 60 * 1000, max: 3 };
const autoReplies = new Map(); // recipient -> timestamps, so one address can't be flooded

function autoReplyAllowed(address, now = Date.now()) {
  const recent = (autoReplies.get(address) || []).filter((t) => now - t < AUTO_REPLY_LIMIT.windowMs);
  if (recent.length >= AUTO_REPLY_LIMIT.max) return false;
  recent.push(now);
  autoReplies.set(address, recent);
  if (autoReplies.size > 5000) autoReplies.clear();
  return true;
}

function autoReplyEnabled(env) {
  return !/^(false|off|0|no)$/i.test(String(env.AUTO_REPLY ?? "true").trim());
}

function rateLimited(key, now = Date.now()) {
  if (!key) return false;
  const recent = (hits.get(key) || []).filter((t) => now - t < RATE_LIMIT.windowMs);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) hits.clear(); // keep memory bounded
  return recent.length > RATE_LIMIT.max;
}

/**
 * Hosts the website is served from. Production domains, plus this Static Web App's
 * default and preview hostnames (e.g. calm-glacier-0b9511c0f-8.eastus2.2.azurestaticapps.net).
 * Extra hosts can be added with the ALLOWED_ORIGINS app setting (comma-separated).
 */
const SITE_HOSTS = ["www.dkglobalinfotech.com", "dkglobalinfotech.com"];
const SWA_HOST_RE = /^calm-glacier-0b9511c0f(?:-[a-z0-9]+)?(?:\.[a-z0-9]+)*\.azurestaticapps\.net$/i;

function hostOf(value) {
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Azure Static Web Apps proxies requests to the managed function, so the function's own
 * Host header is not the public site host. Accept the origin if it matches a known site
 * host, or any public host the platform reports for this request.
 */
function isAllowedOrigin(origin, headers, env = {}) {
  const originHost = hostOf(origin);
  if (!originHost) return false;
  if (SITE_HOSTS.includes(originHost) || SWA_HOST_RE.test(originHost)) return true;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(originHost) && env.ALLOW_LOCALHOST === "true") return true;

  const extra = (env.ALLOWED_ORIGINS || "").split(",").map((s) => hostOf(s.trim()) || s.trim().toLowerCase()).filter(Boolean);
  if (extra.includes(originHost)) return true;

  const reported = [
    hostOf(headers.get("x-ms-original-url") || ""),
    ...(headers.get("x-forwarded-host") || "").split(",").map((s) => s.trim().toLowerCase()),
    (headers.get("host") || "").toLowerCase(),
  ].filter(Boolean);
  return reported.includes(originHost);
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

  // Origin check: only accept submissions from our own website.
  const origin = request.headers.get("origin");
  if (origin && !isAllowedOrigin(origin, request.headers, env)) {
    log.warn && log.warn(`contact: rejected origin ${origin} (host=${request.headers.get("host")}, x-forwarded-host=${request.headers.get("x-forwarded-host")}, x-ms-original-url=${request.headers.get("x-ms-original-url")})`);
    return json(403, { error: "Forbidden.", code: "origin_not_allowed" });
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
    return json(503, { error: "The contact form is temporarily unavailable.", code: "not_configured" });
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
    return json(502, { error: "We couldn't send your message. Please try again shortly.", code: "send_failed" });
  }

  log.info && log.info(`contact: enquiry sent (interest=${result.data.interest})`);

  // Confirmation to the visitor. Never blocks or fails the enquiry itself.
  if (autoReplyEnabled(env) && !to.includes(result.data.email)) {
    if (!autoReplyAllowed(result.data.email)) {
      log.warn && log.warn("contact: auto-reply skipped (per-recipient daily limit reached)");
    } else {
      const replyAddress = env.CONTACT_REPLY_TO || to[0];
      const reply = buildAutoReply(result.data, {
        siteName: env.SITE_NAME || undefined,
        siteUrl: env.SITE_URL || undefined,
        replyAddress,
      });
      try {
        await sendEmail({
          connection, sender, to: [result.data.email], subject: reply.subject, text: reply.text,
          replyTo: replyAddress, replyToName: env.SITE_NAME || "DK Global Infotech",
          ...(fetchImpl ? { fetchImpl } : {}),
        });
        log.info && log.info("contact: auto-reply sent");
      } catch (err) {
        log.warn && log.warn(`contact: auto-reply failed: ${err.message} ${err.detail || ""}`);
      }
    }
  }

  return json(200, { ok: true });
}

module.exports = { handleContact, rateLimited, isAllowedOrigin, autoReplyEnabled, _hits: hits, _autoReplies: autoReplies, MAX_BODY_BYTES };
