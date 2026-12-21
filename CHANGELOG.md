# Changelog

All notable changes to this website are documented here.

## [2.2.0] - 2026-12-21

### Changed
- New "DK orbit" logo: DK monogram with an orbit ring; regenerated favicon, app icons and social share image.
- New tagline "Your partner in cloud & AI" in the header and footer, and as the Home "Why us" and About headings.

## [2.1.0] - 2026-12-21

### Changed
- Rebranded from First Infotech Solutions to **DK Global Infotech**: new DK logo, favicon, app icons and social share image.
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
