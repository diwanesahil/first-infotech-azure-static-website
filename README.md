# DK Global Infotech — website

Production website for DK Global Infotech: Azure and DevOps services, Cloud AI solutions, training courses and student internships.

- **Live site:** https://www.dkglobalinfotech.com (Azure default URL: https://calm-glacier-0b9511c0f.2.azurestaticapps.net)
- **Hosting:** Azure Static Web Apps (static pages + a managed Azure Functions API for the contact form)
- **Stack:** semantic HTML, modern CSS, vanilla JavaScript, a zero-dependency Python build script, and a Node.js 20 Azure Function

## Project structure

```
src/
  site.json              ← business details, navigation and all course data (edit this first)
  partials/layout.html   ← shared <head>, header and footer
  pages/*.html           ← page content with a JSON front-matter block
  assets/css/main.css    ← design system and all styles
  assets/js/main.js      ← navigation, scroll effects, contact form
  assets/img/            ← logo, icon sprite, hero illustration, social image
  static/                ← copied to the site root (staticwebapp.config.json, manifest, favicon)
api/                     ← Azure Functions (Node 20) contact form endpoint + unit tests
scripts/build.py         ← builds src/ into public/ and checks links
scripts/generate_images.py ← regenerates favicon/app icons/social image from the logo
.github/workflows/       ← deploy pipeline and quality checks
```

Course pages (`/training/<slug>/`) are generated from the `courses` list in `src/site.json`, so adding or editing a course is a data change, not an HTML change.

## Local development

Requirements: Python 3.9+ and Node.js 20+.

```bash
python3 scripts/build.py --check      # build into ./public and verify links
npm run serve                         # preview at http://127.0.0.1:4173 (behaves like Azure, incl. 404 page)
```

## Testing

| Suite | What it covers | Command |
| --- | --- | --- |
| Build checks | Internal links, anchors, icons, leftover template tokens | `npm run build` |
| API unit tests | Contact form validation, spam checks, ACS email signing, error codes, rate limiting | `npm run test:api` |
| Browser tests (Playwright) | Every page loads cleanly (no console errors, broken images, failed requests), titles/meta/canonical, desktop + mobile navigation, mobile menu, contact form (validation, success, server errors, API down fallback, rate limit), course pages and fees, 404 page, FAQ, skip link, no horizontal scrolling | `npm run test:e2e` |
| HTML validation | Valid HTML and accessibility rules | `npx html-validate "public/**/*.html"` |
| Lighthouse | Accessibility, SEO, best practices and performance budgets | `npx @lhci/cli@0.14.x autorun --config=.lighthouserc.json` |

First time only: `npm install && npx playwright install chromium`.
Run everything with `npm test` (build, API tests, browser tests).

Browser tests run on a desktop (1366×900) and a mobile (Pixel 7) profile. Useful options:

```bash
npx playwright test --project=mobile          # only the mobile run
npx playwright test contact-form              # only one file
npx playwright test --headed                  # watch the browser
npx playwright show-report                    # open the HTML report after a run
```

The contact form tests mock `/api/contact`, so no email is ever sent. All suites run automatically on every pull request (**Quality checks** workflow); if browser tests fail, screenshots and traces are attached to the run as the `playwright-report` artifact.

To run the full site including the API locally, use the [Static Web Apps CLI](https://learn.microsoft.com/azure/static-web-apps/local-development):

```bash
npm install -g @azure/static-web-apps-cli azure-functions-core-tools@4
cp api/local.settings.example.json api/local.settings.json   # then fill in values
swa start public --api-location api
```

## Updating content

| To change… | Edit |
| --- | --- |
| Email, phone, WhatsApp, city, social links | `src/site.json` → `contact`, `social` (empty values are hidden on the site) |
| Course titles, fees, durations, syllabus | `src/site.json` → `courses` |
| Page text | `src/pages/<page>.html` |
| Header / footer | `src/partials/layout.html` |
| Colours, spacing, typography | tokens at the top of `src/assets/css/main.css` |
| Production domain | `src/site.json` → `url` (used for canonical URLs, sitemap and social tags) |

Run `python3 scripts/build.py --check` after editing to catch broken links.

## Contact form setup (required before launch)

The form posts to `/api/contact`, which sends an email through **Azure Communication Services (ACS) Email**. No email address is exposed in the page source.

1. In Azure, create a **Communication Services** resource and an **Email Communication Service** resource.
2. Add a domain (the free *Azure managed domain* is fine to start, or verify your own) and connect it to the Communication Services resource.
3. In the Static Web App → **Settings → Environment variables**, add:

   | Name | Example |
   | --- | --- |
   | `ACS_CONNECTION_STRING` | `endpoint=https://<name>.communication.azure.com/;accesskey=<key>` |
   | `CONTACT_SENDER` | `DoNotReply@<guid>.azurecomm.net` |
   | `CONTACT_TO` | `you@yourcompany.com` (comma-separate multiple) |

Optional settings:

| Name | Default | Purpose |
| --- | --- | --- |
| `AUTO_REPLY` | on | Sends the visitor a fixed-wording confirmation email. Set to `false` to turn it off. |
| `CONTACT_REPLY_TO` | first `CONTACT_TO` address | Where replies to the confirmation go. |
| `ALLOWED_ORIGINS` | none | Extra website addresses allowed to submit the form. |

The confirmation never repeats the visitor's message, only uses their first name if it looks like a real name, and is limited to 3 per email address per day, so the form can't be used to send spam to other people. If it fails, the enquiry still goes through.

Until the required settings are set the API returns `503` and visitors see a friendly "temporarily unavailable" message (with your email as a fallback if `contact.email` is set in `site.json`).

Spam protection: honeypot field, minimum fill time, origin check, payload size limit and per-IP rate limiting.

The origin check accepts `www.dkglobalinfotech.com`, `dkglobalinfotech.com` and this Static Web App's own `azurestaticapps.net` addresses (including PR previews). If you add another domain, list it in an optional `ALLOWED_ORIGINS` environment variable (comma-separated, e.g. `https://new-domain.com`).

If the form fails, the message shows an error code: **503** = email settings missing, **502** = Azure Communication Services rejected the email (check connection string, sender and connected domain), **403** = submitted from an address not in the origin list.

## Deployment

- **Pull requests** build the site, run tests and deploy to a **preview environment**. The URL is posted on the PR.
- **Merging to `main`** deploys to production.
- The deploy workflow builds `public/` with `scripts/build.py` and deploys it with the API from `api/`.

## Standards built in

- **Accessibility (WCAG 2.2 AA):** semantic landmarks, skip link, visible focus styles, 16px base text, accessible mobile menu (Esc to close), labelled form fields with inline errors, `prefers-reduced-motion` support, sufficient colour contrast.
- **SEO:** unique titles and descriptions, canonical URLs, Open Graph/Twitter cards, `sitemap.xml`, `robots.txt`, JSON-LD (Organization, BreadcrumbList, Course, FAQPage).
- **Security:** strict Content-Security-Policy (no inline scripts or styles), HSTS, X-Frame-Options, Referrer-Policy, Permissions-Policy; API input validation.
- **Performance:** no web fonts or frameworks, SVG icons, long-term caching of versioned CSS/JS, responsive images.
- **Quality gates (CI):** link checking, HTML validation, API unit tests and Lighthouse budgets on every pull request.

## Before launch checklist

- [ ] Fill in `contact` and `social` details in `src/site.json`
- [ ] Configure the contact form environment variables in Azure and send a test enquiry
- [ ] Confirm course fees, durations and syllabus content
- [ ] Review the privacy policy and terms with a legal adviser
- [ ] If you add a custom domain, update `url` in `src/site.json`
- [ ] Confirm the business name and legal entity details
