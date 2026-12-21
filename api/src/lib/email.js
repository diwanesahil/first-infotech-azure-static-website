"use strict";

/**
 * Minimal Azure Communication Services (ACS) Email client using the REST API with
 * HMAC-SHA256 authentication. No SDK dependency, so the function stays small.
 * Docs: https://learn.microsoft.com/rest/api/communication/dataplane/email/send
 */
const crypto = require("node:crypto");

const API_VERSION = "2023-03-31";

/** Parse "endpoint=https://x.communication.azure.com/;accesskey=..." */
function parseConnectionString(cs) {
  if (typeof cs !== "string" || !cs) return null;
  const parts = Object.fromEntries(
    cs.split(";").filter(Boolean).map((kv) => {
      const i = kv.indexOf("=");
      return [kv.slice(0, i).trim().toLowerCase(), kv.slice(i + 1).trim()];
    })
  );
  if (!parts.endpoint || !parts.accesskey) return null;
  return { endpoint: parts.endpoint.replace(/\/+$/, ""), accessKey: parts.accesskey };
}

/** Build the signed headers for an ACS request. Exported for testing. */
function signRequest({ method, url, body, accessKey, date = new Date().toUTCString() }) {
  const u = new URL(url);
  const contentHash = crypto.createHash("sha256").update(body, "utf8").digest("base64");
  const stringToSign = `${method}\n${u.pathname}${u.search}\n${date};${u.host};${contentHash}`;
  const signature = crypto
    .createHmac("sha256", Buffer.from(accessKey, "base64"))
    .update(stringToSign, "utf8")
    .digest("base64");
  return {
    "x-ms-date": date,
    "x-ms-content-sha256": contentHash,
    Authorization: `HMAC-SHA256 SignedHeaders=x-ms-date;host;x-ms-content-sha256&Signature=${signature}`,
  };
}

/**
 * Send a plain-text email through ACS.
 * @param {object} opts
 * @param {{endpoint:string, accessKey:string}} opts.connection
 * @param {string} opts.sender      Verified ACS sender, e.g. DoNotReply@xxx.azurecomm.net
 * @param {string[]} opts.to        Recipient addresses
 * @param {string} [opts.replyTo]   Address replies should go to (the enquirer)
 * @param {string} [opts.replyToName]
 * @param {string} opts.subject
 * @param {string} opts.text
 * @param {typeof fetch} [opts.fetchImpl]
 */
async function sendEmail({ connection, sender, to, replyTo, replyToName, subject, text, fetchImpl = fetch }) {
  const url = `${connection.endpoint}/emails:send?api-version=${API_VERSION}`;
  const payload = {
    senderAddress: sender,
    content: { subject, plainText: text },
    recipients: { to: to.map((address) => ({ address })) },
    userEngagementTrackingDisabled: true,
  };
  if (replyTo) payload.replyTo = [{ address: replyTo, displayName: replyToName || replyTo }];
  const body = JSON.stringify(payload);

  const headers = {
    "Content-Type": "application/json",
    "Operation-Id": crypto.randomUUID(),
    ...signRequest({ method: "POST", url, body, accessKey: connection.accessKey }),
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetchImpl(url, { method: "POST", headers, body, signal: controller.signal });
    if (res.status !== 202 && !res.ok) {
      const detail = await res.text().catch(() => "");
      const err = new Error(`ACS email send failed with HTTP ${res.status}`);
      err.status = res.status;
      err.detail = detail.slice(0, 500);
      throw err;
    }
    return { id: res.headers.get ? res.headers.get("operation-location") : undefined };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { parseConnectionString, signRequest, sendEmail, API_VERSION };
