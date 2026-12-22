"use strict";

/** Allowed values for the "interest" field, mapped to readable labels for the email. */
const INTERESTS = Object.freeze({
  "it-services": "IT services / consulting",
  "cloud-ai": "Cloud AI solutions",
  training: "Training course",
  internship: "Student internship",
  college: "College partnership",
  other: "Something else",
});

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[a-z]{2,}$/i;
const PHONE_RE = /^\+?[\d\s()-]+$/;
const PHONE_DIGITS = { min: 10, max: 15 }; // 10-digit Indian mobile up to E.164 maximum
// Submissions faster than this are almost certainly automated.
const MIN_FILL_MS = 2500;

/** Remove control characters (keeps \n and \t in multi-line fields) and trim. */
function clean(value, { multiline = false } = {}) {
  if (typeof value !== "string") return "";
  const pattern = multiline ? /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g : /[\u0000-\u001F\u007F]/g;
  return value.replace(pattern, "").trim();
}

/**
 * Validate and normalise a contact form submission.
 * @returns {{ ok: true, data: object } | { ok: false, errors: Record<string,string> } | { ok: true, spam: true }}
 */
function validateContact(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: { form: "Invalid request body." } };
  }

  // Honeypot and timing checks: pretend success so bots learn nothing.
  if (clean(input.company_website) !== "") return { ok: true, spam: true };
  const elapsed = Number(input.elapsedMs);
  if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed < MIN_FILL_MS) return { ok: true, spam: true };

  const data = {
    name: clean(input.name),
    email: clean(input.email).toLowerCase(),
    phone: clean(input.phone),
    interest: clean(input.interest),
    message: clean(input.message, { multiline: true }),
    consent: input.consent === true || input.consent === "yes" || input.consent === "true",
  };

  const errors = {};
  if (data.name.length < 2 || data.name.length > 100) errors.name = "Please enter your name (2–100 characters).";
  if (!EMAIL_RE.test(data.email) || data.email.length > 150) errors.email = "Please enter a valid email address.";
  const phoneDigits = data.phone.replace(/\D/g, "").length;
  if (!PHONE_RE.test(data.phone) || phoneDigits < PHONE_DIGITS.min || phoneDigits > PHONE_DIGITS.max || data.phone.length > 20) {
    errors.phone = "Please enter a valid mobile number (10 to 15 digits, e.g. 98765 43210).";
  }
  if (!Object.prototype.hasOwnProperty.call(INTERESTS, data.interest)) errors.interest = "Please choose an option.";
  if (data.message.length < 10 || data.message.length > 2000) errors.message = "Please enter a message (10–2000 characters).";
  if (!data.consent) errors.consent = "Consent is required so we can reply.";

  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, data: { ...data, interestLabel: INTERESTS[data.interest] } };
}

/** Build the plain-text notification email. Plain text avoids any HTML injection. */
function buildEmail(data, { receivedAt = new Date(), siteName = "DK Global Infotech" } = {}) {
  const subject = `Website enquiry: ${data.interestLabel} from ${data.name}`.slice(0, 200);
  const lines = [
    `New enquiry from the ${siteName} website`,
    "",
    `Name:      ${data.name}`,
    `Email:     ${data.email}`,
    `Mobile:    ${data.phone}`,
    `Interest:  ${data.interestLabel}`,
    `Received:  ${receivedAt.toISOString()}`,
    "",
    "Message:",
    data.message,
    "",
    "Reply directly to this email to respond to the sender.",
  ];
  return { subject, text: lines.join("\n") };
}

/**
 * Name used in the greeting of the auto-reply. Visitor input is only used if it looks like
 * a real name (letters, apostrophes, hyphens), so the form can't be used to email arbitrary text.
 */
function safeFirstName(name) {
  const first = String(name || "").trim().split(/\s+/)[0] || "";
  return /^[\p{L}][\p{L}\p{M}'-]{0,29}$/u.test(first) ? first : "";
}

/**
 * Fixed-wording confirmation sent to the visitor. It deliberately does NOT repeat the
 * visitor's message, so the form can't be abused to send spam content to third parties.
 */
function buildAutoReply(data, { siteName = "DK Global Infotech", siteUrl = "https://www.dkglobalinfotech.com", replyAddress = "" } = {}) {
  const first = safeFirstName(data.name);
  const subject = `We've received your enquiry - ${siteName}`;
  const lines = [
    `Hi ${first || "there"},`,
    "",
    `Thank you for contacting ${siteName}. We've received your enquiry about: ${data.interestLabel}.`,
    "",
    replyAddress
      ? `We'll get back to you by email from ${replyAddress} as soon as we can. If you need to add anything, simply reply to this email.`
      : "We'll get back to you by email as soon as we can. If you need to add anything, simply reply to this email.",
    "",
    "Best regards,",
    siteName,
    siteUrl,
    "",
    "---",
    `This is an automatic confirmation because this email address was entered in the contact form at ${siteUrl}.`,
    "If you didn't contact us, you can safely ignore this email.",
  ];
  return { subject, text: lines.join("\n") };
}

module.exports = { validateContact, buildEmail, buildAutoReply, safeFirstName, INTERESTS, MIN_FILL_MS };
