# Changelog

All notable changes to this website are documented here.

## [2.4.1] - 2026-12-23

### Changed
- Course durations: Azure Cloud Engineering, Terraform on Azure, Docker, Kubernetes & AKS and Azure DevOps are now **12 weeks** each; the Complete Azure & DevOps Program is **18 weeks**.

## [2.4.0] - 2026-12-22

### Changed
- Contact form: **mobile number is now required** (10–15 digits; spaces, +, (), - allowed), validated in the browser and on the server. Field relabelled "Mobile number" with a hint about country codes. Privacy policy updated.

## [2.3.0] - 2026-12-22

### Added
- Automatic confirmation email to the visitor after a successful enquiry (fixed wording, replies go to the business inbox). On by default; `AUTO_REPLY=false` turns it off; `CONTACT_REPLY_TO` sets the reply address.
- Abuse protection for confirmations: visitor's message is never echoed, name used only if it looks like a real name, max 3 per address per day, never blocks the enquiry.
- Privacy policy mentions the confirmation email.

## [2.2.2] - 2026-12-22

### Fixed
- Contact form returned **403 Forbidden** on the live site: the origin check compared against Azure's internal host header. It now accepts the site's own domains and Static Web App hostnames, plus any host Azure reports for the request (`x-ms-original-url`, `x-forwarded-host`), and an optional `ALLOWED_ORIGINS` setting.

### Added
- Error responses include a diagnostic `code`, and the form's error message shows the HTTP status (e.g. "Error 502").

## [2.2.1] - 2026-12-22

### Changed
- Contact email shown on the site is now `contact@dkglobalinfotech.com` (replaces the personal address).

## [2.2.0] - 2026-12-21

### Added
- Playwright browser test suite (desktop and mobile): page health, SEO tags, navigation and mobile menu, contact form flows (mocked API), course pages, 404, FAQ, skip link and horizontal-overflow checks.
- Browser tests run in the Quality checks workflow on every pull request, with screenshots and traces on failure.
- Root `package.json` with `npm test`, `npm run test:e2e`, `npm run serve` and related scripts.

## [2.1.1] - 2026-12-21

### Fixed
- Changed images (logo, icons, share image, favicon) now show immediately: image URLs get a content-hash `?v=` version, so browsers no longer serve a cached old copy for up to 7 days.

## [2.1.0] - 2026-12-21

### Changed
- Rebranded from First Infotech Solutions to **DK Global Infotech**: new DK globe logo, favicon, app icons and social share image.
- New tagline: "Your partner in Cloud, DevOps & AI".
- Canonical URLs, sitemap and social tags now use the custom domain `https://www.dkglobalinfotech.com`.
- Contact email shown on the site set to the owner's address.

## [2.0.0] - 2026-12-21

### Added
- Multi-page site: Home, Services, Cloud AI, Training, five course pages, Internships, About, Contact, Privacy, Terms and a custom 404.
- Central `src/site.json` for business details, navigation and course data.
- Zero-dependency build script with built-in internal link, anchor and icon checking.
- Contact form API (Azure Functions, Node 20) sending email via Azure Communication Services, with validation and spam protection, plus unit tests.
- `staticwebapp.config.json` with security headers, caching rules and 404 handling.
- SEO: canonical URLs, Open Graph/Twitter tags, sitemap, robots.txt and structured data.
- Logo, favicon, app icons, social share image and SVG icon set.
- Quality workflow: HTML validation, Lighthouse budgets and API tests on pull requests.
- Dependabot, `.editorconfig`, `.gitignore`.

### Changed
- Redesigned UI with a documented design system, readable 16px base text and accessible components.
- Deploy workflow now builds the site, runs tests and deploys the API; updated to `actions/checkout@v4`.

### Removed
- Single-page `index.html`, minified `styles.css`, `script.js` and the hard-coded email address in client code.
- Internal "placeholder" and "proposed" notes that were visible to visitors.
