/**
 * DK Global Infotech — site behaviour.
 * No dependencies. Loaded with `defer`, so the DOM is ready when this runs.
 */
(() => {
  "use strict";

  document.documentElement.classList.add("js");

  /* ---------- Mobile navigation ---------- */
  const toggle = document.querySelector(".nav-toggle");
  const nav = document.getElementById("site-nav");
  const desktopNav = window.matchMedia("(min-width: 961px)");

  const setNav = (open) => {
    if (!toggle || !nav) return;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    nav.classList.toggle("is-open", open);
    document.body.classList.toggle("nav-open", open);
  };

  if (toggle && nav) {
    toggle.addEventListener("click", () => setNav(toggle.getAttribute("aria-expanded") !== "true"));
    nav.addEventListener("click", (e) => { if (e.target.closest("a")) setNav(false); });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
        setNav(false);
        toggle.focus();
      }
    });
    desktopNav.addEventListener("change", (e) => { if (e.matches) setNav(false); });
  }

  /* ---------- Header shadow on scroll ---------- */
  const header = document.querySelector(".site-header");
  if (header) {
    const onScroll = () => header.classList.toggle("is-scrolled", window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  /* ---------- Footer year ---------- */
  document.querySelectorAll("[data-year]").forEach((el) => { el.textContent = String(new Date().getFullYear()); });

  /* ---------- Reveal on scroll (CSS disables it for reduced motion) ---------- */
  const revealEls = document.querySelectorAll("[data-reveal]");
  if ("IntersectionObserver" in window && revealEls.length) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });

    revealEls.forEach((el) => {
      // Stagger siblings inside the same group.
      const group = el.parentElement ? Array.from(el.parentElement.children).filter((c) => c.hasAttribute("data-reveal")) : [];
      const idx = Math.max(0, group.indexOf(el));
      el.style.setProperty("--reveal-delay", `${Math.min(idx * 70, 350)}ms`);
      el.classList.add("reveal");
      io.observe(el);
    });
  }

  /* ---------- Contact form ---------- */
  const form = document.getElementById("contact-form");
  if (!form) return;

  const status = document.getElementById("form-status");
  const submit = form.querySelector('button[type="submit"]');
  const startedAt = Date.now();

  // Preselect the interest from ?topic=… (e.g. links from course pages).
  const topic = new URLSearchParams(window.location.search).get("topic");
  if (topic) {
    const select = form.elements.namedItem("interest");
    const match = select && Array.from(select.options).find((o) => o.value === topic);
    if (match) select.value = topic;
    const course = new URLSearchParams(window.location.search).get("course");
    const message = form.elements.namedItem("message");
    if (course && message && !message.value) message.value = `I'd like to know more about: ${course.slice(0, 120)}`;
  }

  const messages = {
    name: "Please enter your name.",
    email: "Please enter a valid email address, e.g. name@example.com.",
    phone: "Please enter a valid mobile number (10 to 15 digits, e.g. 98765 43210).",
    interest: "Please choose what you're interested in.",
    message: "Please add a short message (at least 10 characters).",
    consent: "Please confirm you agree so we can reply to you.",
  };

  // Same rule as the server: digits, spaces, + ( ) - only, with 10 to 15 digits in total.
  const isValidPhone = (value) => {
    const v = value.trim();
    const digits = v.replace(/\D/g, "");
    return /^\+?[\d\s()-]+$/.test(v) && digits.length >= 10 && digits.length <= 15;
  };

  const showError = (field, text) => {
    const err = document.getElementById(`${field.name}-error`);
    field.setAttribute("aria-invalid", text ? "true" : "false");
    if (err) err.textContent = text || "";
  };

  const validate = () => {
    let firstInvalid = null;
    ["name", "email", "phone", "interest", "message", "consent"].forEach((name) => {
      const field = form.elements.namedItem(name);
      if (!field) return;
      let ok = field.checkValidity();
      if (name === "message" && field.value.trim().length < 10) ok = false;
      if (name === "name" && field.value.trim().length < 2) ok = false;
      if (name === "phone" && !isValidPhone(field.value)) ok = false;
      showError(field, ok ? "" : messages[name]);
      if (!ok && !firstInvalid) firstInvalid = field;
    });
    return firstInvalid;
  };

  form.querySelectorAll("input, select, textarea").forEach((field) => {
    field.addEventListener("blur", () => {
      if (field.getAttribute("aria-invalid") === "true") validate();
    });
  });

  const setStatus = (text, kind) => {
    status.textContent = text;
    status.className = `form-status ${kind ? `is-${kind}` : ""}`.trim();
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    setStatus("", "");
    const invalid = validate();
    if (invalid) {
      invalid.focus();
      setStatus("Please fix the highlighted fields.", "error");
      return;
    }

    const data = Object.fromEntries(new FormData(form).entries());
    data.elapsedMs = Date.now() - startedAt;
    data.consent = Boolean(data.consent);

    const label = submit.querySelector("[data-label]");
    const original = label ? label.textContent : "";
    submit.disabled = true;
    if (label) label.textContent = "Sending…";

    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(data),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 400 && body.fields) {
        Object.entries(body.fields).forEach(([name, text]) => {
          const field = form.elements.namedItem(name);
          if (field) showError(field, text);
        });
        setStatus(body.error || "Please check the highlighted fields.", "error");
        return;
      }
      if (res.status === 429) {
        setStatus(body.error || "Too many messages. Please try again later.", "error");
        return;
      }
      if (!res.ok) {
        const err = new Error(body.error || `Request failed (${res.status})`);
        err.status = res.status;
        throw err;
      }
      form.reset();
      setStatus("Thank you — your message has been sent. We'll reply by email soon.", "success");
    } catch (err) {
      const fallback = form.dataset.fallbackEmail;
      const ref = err && err.status ? ` (Error ${err.status})` : "";
      setStatus(
        fallback
          ? `Sorry, we couldn't send your message just now. Please try again, or email us at ${fallback}.${ref}`
          : `Sorry, we couldn't send your message just now. Please try again in a few minutes.${ref}`,
        "error"
      );
    } finally {
      submit.disabled = false;
      if (label) label.textContent = original;
      status.focus();
    }
  });
})();
