#!/usr/bin/env python3
"""
Static site builder for DK Global Infotech.

Zero dependencies (Python 3.9+ standard library only).

  src/site.json            central configuration (contact details, nav, courses)
  src/partials/layout.html shared page shell (head, header, footer)
  src/pages/*.html         page bodies with a JSON front-matter block
  src/assets/              CSS, JS and images, copied as-is
  src/static/              files copied to the site root (config, robots, manifest)

Output goes to ./public, which is what Azure Static Web Apps deploys.

Usage:
  python3 scripts/build.py            build the site
  python3 scripts/build.py --check    build, then fail on broken internal links or leftover tokens
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import html
import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
OUT = ROOT / "public"
ICON_SPRITE = "/assets/img/icons.svg"

TOKEN = re.compile(r"\{\{\s*([^{}]+?)\s*\}\}")
FRONT_MATTER = re.compile(r"\A---\s*\n(.*?)\n---\s*\n", re.S)


def esc(value: object) -> str:
    return html.escape(str(value), quote=True)


def icon(name: str, extra: str = "") -> str:
    cls = f"icon {extra}".strip()
    return f'<svg class="{cls}" aria-hidden="true" focusable="false"><use href="{ICON_SPRITE}#{name}"></use></svg>'


def lookup(data: dict, dotted: str):
    cur: object = data
    for part in dotted.split("."):
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            raise KeyError(dotted)
    return cur


def inr(amount: int) -> str:
    """Format a number in Indian digit grouping, e.g. 128000 -> 1,28,000."""
    s = str(int(amount))
    if len(s) <= 3:
        return s
    head, tail = s[:-3], s[-3:]
    parts = []
    while len(head) > 2:
        parts.insert(0, head[-2:])
        head = head[:-2]
    if head:
        parts.insert(0, head)
    return ",".join(parts + [tail])


# --------------------------------------------------------------------------- components

def c_course_cards(site: dict, page: dict) -> str:
    cards = []
    for c in site["courses"]:
        featured = c.get("featured")
        badge = '<span class="badge badge-featured">Best value</span>' if featured else f'<span class="badge">{esc(c["level"])}</span>'
        saving = f'<span>Save &#8377;{inr(c["saving"])}</span>' if c.get("saving") else "<span>per learner</span>"
        cards.append(f"""
        <article class="card course-card{' is-featured' if featured else ''}" data-reveal>
          <div class="course-top">
            <span class="icon-tile tone-{esc(c['tone'])}">{icon(c['icon'])}</span>
            {badge}
          </div>
          <h3><a class="card-link" href="/training/{esc(c['slug'])}/">{esc(c['title'])}</a></h3>
          <p>{esc(c['summary'])}</p>
          <ul class="course-meta">
            <li>{icon('clock')} {esc(c['duration'])}</li>
            <li>{icon('monitor')} Live + labs</li>
          </ul>
          <div class="course-price"><strong>&#8377;{inr(c['price'])}</strong>{saving}</div>
          <span class="link-arrow">View course {icon('arrow-right')}</span>
        </article>""")
    return f'<div class="grid grid-3">{"".join(cards)}\n      </div>'


def c_faq(site: dict, page: dict) -> str:
    items = []
    for q, a in page.get("faqs", []):
        items.append(f"""
        <details>
          <summary>{esc(q)} {icon('chevron-down')}</summary>
          <div class="faq-body"><p>{a}</p></div>
        </details>""")
    return f'<div class="faq">{"".join(items)}\n      </div>'


def c_cta(site: dict, page: dict) -> str:
    cta = page.get("cta") or {}
    title = cta.get("title", "Let's build your cloud future together")
    text = cta.get("text", "Tell us what you're working on, whether it's a cloud project, a course or an internship, and we'll suggest the best next step.")
    label = cta.get("label", "Start a conversation")
    href = cta.get("href", "/contact/")
    return f"""
    <section class="section-sm" aria-labelledby="cta-title">
      <div class="container">
        <div class="cta-band" data-reveal>
          <div class="cta-band-inner">
            <div>
              <h2 id="cta-title">{esc(title)}</h2>
              <p class="mb-0">{esc(text)}</p>
            </div>
            <a class="btn btn-light" href="{esc(href)}">{esc(label)} {icon('arrow-right', 'icon-arrow')}</a>
          </div>
        </div>
      </div>
    </section>"""


def c_tech_strip(site: dict, page: dict) -> str:
    techs = [("cloud", "Microsoft Azure"), ("layers", "Terraform"), ("helm", "Kubernetes & AKS"),
             ("box", "Docker"), ("infinity", "Azure DevOps"), ("git-branch", "GitHub Actions"), ("sparkles", "Azure AI")]
    items = "".join(f"<li>{icon(i)} {esc(t)}</li>" for i, t in techs)
    return f"""
    <section class="tech-strip" aria-label="Technologies we work with">
      <div class="container tech-strip-inner">
        <p>Technologies we work with</p>
        <ul class="tech-list">{items}</ul>
      </div>
    </section>"""


def contact_items(site: dict, include_form_link: bool = True) -> list[tuple[str, str, str]]:
    c = site["contact"]
    items: list[tuple[str, str, str]] = []
    if c.get("email"):
        items.append(("mail", "Email", f'<a href="mailto:{esc(c["email"])}">{esc(c["email"])}</a>'))
    if c.get("phone"):
        tel = re.sub(r"[^\d+]", "", c["phone"])
        items.append(("phone", "Phone", f'<a href="tel:{esc(tel)}">{esc(c["phone"])}</a>'))
    if c.get("whatsapp"):
        wa = re.sub(r"\D", "", c["whatsapp"])
        items.append(("message", "WhatsApp", f'<a href="https://wa.me/{esc(wa)}" rel="noopener">{esc(c["whatsapp"])}</a>'))
    place = ", ".join(x for x in (c.get("city"), c.get("region"), c.get("country")) if x)
    if place:
        items.append(("map-pin", "Location", f"{esc(place)} &middot; Online sessions available"))
    if c.get("hours"):
        items.append(("clock", "Hours", esc(c["hours"])))
    socials = [(k, v) for k, v in site.get("social", {}).items() if v]
    if socials:
        links = " &middot; ".join(f'<a href="{esc(v)}" rel="noopener">{esc(k.title() if k != "linkedin" else "LinkedIn")}</a>' for k, v in socials)
        items.append(("link", "Follow us", links))
    if include_form_link and not c.get("email"):
        items.insert(0, ("mail", "Enquiries", '<a href="/contact/#contact-form">Send us a message</a>'))
    return items


def c_contact_details(site: dict, page: dict) -> str:
    rows = "".join(
        f'<li><span class="icon-tile tone-blue">{icon(i)}</span><div><strong>{esc(label)}</strong>{value}</div></li>'
        for i, label, value in contact_items(site, include_form_link=False)
    )
    return f'<ul class="contact-list">{rows}</ul>'


def c_contact_form(site: dict, page: dict) -> str:
    fallback = site["contact"].get("email", "")
    fb_attr = f' data-fallback-email="{esc(fallback)}"' if fallback else ""
    options = [("", "Choose an option"), ("it-services", "IT services / consulting"), ("cloud-ai", "Cloud AI solutions"),
               ("training", "Training course"), ("internship", "Student internship"), ("college", "College partnership"), ("other", "Something else")]
    opts = "".join(f'<option value="{v}">{esc(t)}</option>' for v, t in options)
    return f"""
      <form id="contact-form" class="form-card" action="/api/contact" method="post" novalidate{fb_attr}>
        <div class="form-grid">
          <div class="field">
            <label for="name">Full name <span class="req" aria-hidden="true">*</span></label>
            <input id="name" name="name" type="text" autocomplete="name" required minlength="2" maxlength="100" aria-describedby="name-error">
            <p id="name-error" class="field-error" aria-live="polite"></p>
          </div>
          <div class="field">
            <label for="email">Email address <span class="req" aria-hidden="true">*</span></label>
            <input id="email" name="email" type="email" autocomplete="email" required maxlength="150" aria-describedby="email-error">
            <p id="email-error" class="field-error" aria-live="polite"></p>
          </div>
          <div class="field">
            <label for="phone">Mobile number <span class="req" aria-hidden="true">*</span></label>
            <input id="phone" name="phone" type="tel" autocomplete="tel" required maxlength="20" inputmode="tel" placeholder="e.g. 98765 43210" aria-describedby="phone-hint phone-error">
            <p id="phone-hint" class="hint">Include the country code if you're outside India.</p>
            <p id="phone-error" class="field-error" aria-live="polite"></p>
          </div>
          <div class="field">
            <label for="interest">I'm interested in <span class="req" aria-hidden="true">*</span></label>
            <select id="interest" name="interest" required aria-describedby="interest-error">{opts}</select>
            <p id="interest-error" class="field-error" aria-live="polite"></p>
          </div>
          <div class="field full">
            <label for="message">How can we help? <span class="req" aria-hidden="true">*</span></label>
            <textarea id="message" name="message" required minlength="10" maxlength="2000" aria-describedby="message-hint message-error"></textarea>
            <p id="message-hint" class="hint">A few lines about your project, the course you're considering or your internship goals.</p>
            <p id="message-error" class="field-error" aria-live="polite"></p>
          </div>
          <div class="hp-field" aria-hidden="true">
            <label for="company_website">Leave this field empty</label>
            <input id="company_website" name="company_website" type="text" tabindex="-1" autocomplete="off">
          </div>
          <div class="field full">
            <label class="checkbox">
              <input id="consent" name="consent" type="checkbox" value="yes" required aria-describedby="consent-error">
              <span>I agree that {esc(site['name'])} can use these details to reply to my enquiry, as described in the <a href="/privacy/">privacy policy</a>.</span>
            </label>
            <p id="consent-error" class="field-error" aria-live="polite"></p>
          </div>
          <div class="full stack">
            <button class="btn btn-primary btn-block" type="submit"><span data-label>Send message</span> {icon('arrow-right', 'icon-arrow')}</button>
            <p id="form-status" class="form-status" role="status" tabindex="-1"></p>
            <p class="form-note">Fields marked <span class="req">*</span> are required. We never share your details.</p>
          </div>
        </div>
      </form>"""


COMPONENTS = {
    "course_cards": c_course_cards,
    "faq": c_faq,
    "cta": c_cta,
    "tech_strip": c_tech_strip,
    "contact_details": c_contact_details,
    "contact_form": c_contact_form,
}


# --------------------------------------------------------------------------- page assembly

def render_tokens(text: str, ctx: dict) -> str:
    def repl(m: re.Match) -> str:
        key = m.group(1)
        if key.startswith("icon:"):
            name, _, extra = key[5:].partition("|")
            return icon(name.strip(), extra.strip())
        if key.startswith("component:"):
            name = key[10:].strip()
            return COMPONENTS[name](ctx["site"], ctx["page"])
        if key.startswith("raw:"):
            return str(lookup(ctx, key[4:].strip()))
        if key in ctx and isinstance(ctx[key], str):
            return ctx[key]
        value = lookup(ctx, key)
        # page.* values that are pre-rendered HTML are marked by a leading underscore key
        if key in ctx.get("_html_keys", set()):
            return str(value)
        return esc(value)
    return TOKEN.sub(repl, text)


def breadcrumbs(site: dict, trail: list[tuple[str, str]]) -> str:
    items = ['<li><a href="/">Home</a></li>']
    for i, (label, href) in enumerate(trail):
        if i == len(trail) - 1:
            items.append(f'<li><span aria-current="page">{esc(label)}</span></li>')
        else:
            items.append(f'<li><a href="{esc(href)}">{esc(label)}</a></li>')
    return f'<nav class="breadcrumbs" aria-label="Breadcrumb"><ol>{"".join(items)}</ol></nav>'


def page_hero(site: dict, meta: dict) -> str:
    hero = meta.get("hero")
    if not hero:
        return ""
    chips = "".join(f'<span class="chip">{icon(i)} {esc(t)}</span>' for i, t in hero.get("chips", []))
    chips_html = f'<div class="page-hero-meta">{chips}</div>' if chips else ""
    actions = ""
    if hero.get("actions"):
        btns = "".join(
            f'<a class="btn {"btn-primary" if a.get("style") != "ghost" else "btn-ghost-light"}" href="{esc(a["href"])}">{esc(a["label"])}'
            + (f' {icon("arrow-right", "icon-arrow")}' if a.get("style") != "ghost" else "") + "</a>"
            for a in hero["actions"]
        )
        actions = f'<div class="btn-row mt-6">{btns}</div>'
    return f"""
    <section class="page-hero">
      <div class="container">
        {breadcrumbs(site, meta.get('trail', []))}
        <p class="eyebrow">{esc(hero.get('eyebrow', ''))}</p>
        <h1>{esc(hero['title'])}</h1>
        <p class="lead">{esc(hero.get('lead', ''))}</p>
        {chips_html}{actions}
      </div>
    </section>"""


def jsonld_blocks(site: dict, meta: dict) -> str:
    url = site["url"]
    org = {
        "@context": "https://schema.org",
        "@type": "EducationalOrganization",
        "@id": f"{url}/#organization",
        "name": site["name"],
        "url": f"{url}/",
        "logo": f"{url}/assets/img/apple-touch-icon.png",
        "description": site["description"],
        "address": {"@type": "PostalAddress", "addressCountry": "IN"},
    }
    if site["contact"].get("email"):
        org["email"] = site["contact"]["email"]
    if site["contact"].get("phone"):
        org["telephone"] = site["contact"]["phone"]
    if site["contact"].get("city"):
        org["address"]["addressLocality"] = site["contact"]["city"]
    same_as = [v for v in site.get("social", {}).values() if v]
    if same_as:
        org["sameAs"] = same_as
    blocks = [org]
    if meta["path"] == "/":
        blocks.append({"@context": "https://schema.org", "@type": "WebSite", "name": site["name"], "url": f"{url}/",
                       "publisher": {"@id": f"{url}/#organization"}})
    trail = meta.get("trail")
    if trail:
        elems = [{"@type": "ListItem", "position": 1, "name": "Home", "item": f"{url}/"}]
        for i, (label, href) in enumerate(trail, start=2):
            elems.append({"@type": "ListItem", "position": i, "name": label, "item": f"{url}{href}"})
        blocks.append({"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": elems})
    if meta.get("faqs"):
        blocks.append({"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
            {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": re.sub(r"<[^>]+>", "", a)}}
            for q, a in meta["faqs"]]})
    if meta.get("course"):
        c = meta["course"]
        blocks.append({
            "@context": "https://schema.org", "@type": "Course", "name": c["title"], "description": c["intro"],
            "provider": {"@id": f"{url}/#organization"},
            "offers": {"@type": "Offer", "category": "Paid", "price": c["price"], "priceCurrency": "INR",
                       "url": f"{url}/training/{c['slug']}/"},
            "hasCourseInstance": {"@type": "CourseInstance", "courseMode": "Blended", "courseWorkload": c["duration"]},
        })
    scripts = []
    for b in blocks:
        payload = json.dumps(b, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
        scripts.append(f'<script type="application/ld+json">{payload}</script>')
    return "\n  ".join(scripts)


def nav_html(site: dict, active: str | None) -> str:
    out = []
    for item in site["nav"]:
        cur = ' aria-current="page"' if item["id"] == active else ""
        out.append(f'<li><a href="{esc(item["href"])}"{cur}>{esc(item["label"])}</a></li>')
    return "\n          ".join(out)


def footer_contact_html(site: dict) -> str:
    return "\n            ".join(f"<li>{icon(i)}<span>{v}</span></li>" for i, _label, v in contact_items(site))


def course_page(site: dict, c: dict) -> tuple[dict, str]:
    meta = {
        "title": f"{c['title']} Course",
        "description": f"{c['summary']} {c['duration']}, {c['level'].lower()}. Live instructor-led training with hands-on labs from {site['name']}.",
        "path": f"/training/{c['slug']}/",
        "nav": "training",
        "trail": [["Training", "/training/"], [c["title"], f"/training/{c['slug']}/"]],
        "course": c,
        "hero": {
            "eyebrow": "Training course",
            "title": c["title"],
            "lead": c["intro"],
            "chips": [["clock", c["duration"]], ["target", c["level"]], ["monitor", "Live + hands-on labs"]],
        },
        "cta": {"title": f"Ready to start {c['title']}?", "text": "Ask about the next batch, payment options or whether this course is the right fit for you.",
                "label": "Enquire about this course", "href": f"/contact/?topic=training&course={c['title'].replace('&', 'and').replace(' ', '+')}"},
    }
    modules = "".join(f"<li><div><h3>{esc(m['title'])}</h3><p>{esc(m['text'])}</p></div></li>" for m in c["modules"])
    outcomes = "".join(f"<li>{icon('check-circle')}<span>{esc(o)}</span></li>" for o in c["outcomes"])
    audience = "".join(f"<li>{icon('check')}<span>{esc(a)}</span></li>" for a in c["audience"])
    prereq = "".join(f"<li>{icon('check')}<span>{esc(p)}</span></li>" for p in c["prerequisites"])
    saving = f"<p class='small muted mb-0'>Save &#8377;{inr(c['saving'])} compared with booking the four courses separately.</p>" if c.get("saving") else ""
    enquire = meta["cta"]["href"]
    body = f"""
    <section class="section">
      <div class="container course-layout">
        <div>
          <h2>What you'll learn</h2>
          <p class="lead">The course is organised into practical modules. Each one combines short explanations with guided labs you complete yourself.</p>
          <ol class="modules mt-6">{modules}</ol>

          <h2 class="mt-7">By the end of this course you will be able to</h2>
          <ul class="check-list">{outcomes}</ul>

          <div class="grid grid-2 mt-7">
            <div class="panel">
              <h3>Who it's for</h3>
              <ul class="check-list">{audience}</ul>
            </div>
            <div class="panel">
              <h3>Before you start</h3>
              <ul class="check-list">{prereq}</ul>
            </div>
          </div>
        </div>
        <aside class="course-aside" aria-label="Course summary">
          <div class="summary-card">
            <p class="small muted mb-0">Course fee</p>
            <p class="price">&#8377;{inr(c['price'])}</p>
            {saving}
            <dl>
              <div><dt>Duration</dt><dd>{esc(c['duration'])}</dd></div>
              <div><dt>Level</dt><dd>{esc(c['level'])}</dd></div>
              <div><dt>Format</dt><dd>{esc(c['format'])}</dd></div>
              <div><dt>Modules</dt><dd>{len(c['modules'])}</dd></div>
            </dl>
            <a class="btn btn-primary btn-block" href="{esc(enquire)}">Enquire now {icon('arrow-right', 'icon-arrow')}</a>
            <p class="small muted mt-5 mb-0">Batch dates, schedules and payment options are confirmed when you enquire.</p>
          </div>
        </aside>
      </div>
    </section>
{{{{ component:cta }}}}
"""
    return meta, body


def parse_page(path: Path) -> tuple[dict, str]:
    raw = path.read_text(encoding="utf-8")
    m = FRONT_MATTER.match(raw)
    if not m:
        raise SystemExit(f"{path}: missing front matter")
    meta = json.loads(m.group(1))
    return meta, raw[m.end():]


ASSET_REF = re.compile(r'="((?:https?://[^"/]+)?)(/assets/img/[^"#?]+|/favicon\.ico|/site\.webmanifest)(#[^"]*)?"')
_hash_cache: dict[str, str] = {}


def file_hash(url_path: str) -> str:
    """Short content hash of a built file, used as a cache-busting ?v= query."""
    if url_path not in _hash_cache:
        f = OUT / url_path.lstrip("/")
        _hash_cache[url_path] = hashlib.sha256(f.read_bytes()).hexdigest()[:10] if f.exists() else "0"
    return _hash_cache[url_path]


def version_assets(text: str) -> str:
    """Append ?v=<hash> to image, favicon and manifest URLs so browsers fetch new versions immediately."""
    return ASSET_REF.sub(lambda m: f'="{m.group(1)}{m.group(2)}?v={file_hash(m.group(2))}{m.group(3) or ""}"', text)


def output_file(url_path: str) -> Path:
    if url_path.endswith(".html"):
        return OUT / url_path.lstrip("/")
    return OUT / url_path.strip("/") / "index.html" if url_path != "/" else OUT / "index.html"


def build(check: bool) -> int:
    site = json.loads((SRC / "site.json").read_text(encoding="utf-8"))
    layout = (SRC / "partials" / "layout.html").read_text(encoding="utf-8")

    if OUT.exists():
        shutil.rmtree(OUT)
    shutil.copytree(SRC / "assets", OUT / "assets")
    for f in (SRC / "static").iterdir():
        shutil.copy2(f, OUT / f.name)

    asset = {
        "css": hashlib.sha256((SRC / "assets/css/main.css").read_bytes()).hexdigest()[:10],
        "js": hashlib.sha256((SRC / "assets/js/main.js").read_bytes()).hexdigest()[:10],
    }

    pages: list[tuple[dict, str]] = [parse_page(p) for p in sorted((SRC / "pages").glob("*.html"))]
    pages += [course_page(site, c) for c in site["courses"]]

    sitemap_urls = []
    for meta, body in pages:
        meta.setdefault("robots", "index, follow")
        meta["fullTitle"] = meta.get("fullTitle") or f"{meta['title']} | {site['name']}"
        meta["canonical"] = f"{site['url']}{meta['path']}" if not meta["path"].endswith(".html") else f"{site['url']}/"
        meta["ogType"] = "website"
        page_ctx = {"site": site, "page": meta}
        content = render_tokens(body, page_ctx)
        meta["hero"] = page_hero(site, meta)
        meta["jsonld"] = jsonld_blocks(site, meta)
        ctx = {
            "site": site, "page": meta, "asset": asset, "year": str(dt.date.today().year),
            "nav": nav_html(site, meta.get("nav")), "footer_contact": footer_contact_html(site), "content": content,
            "_html_keys": {"page.hero", "page.jsonld"},
        }
        out_html = version_assets(render_tokens(layout, ctx))
        dest = output_file(meta["path"])
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(out_html, encoding="utf-8")
        if "noindex" not in meta["robots"]:
            sitemap_urls.append((meta["path"], meta.get("priority", "0.7")))

    today = dt.date.today().isoformat()
    sm = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for p, prio in sorted(sitemap_urls):
        sm.append(f"  <url><loc>{site['url']}{p}</loc><lastmod>{today}</lastmod><priority>{prio}</priority></url>")
    sm.append("</urlset>")
    (OUT / "sitemap.xml").write_text("\n".join(sm) + "\n", encoding="utf-8")
    (OUT / "robots.txt").write_text(f"User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: {site['url']}/sitemap.xml\n", encoding="utf-8")

    print(f"Built {len(pages)} pages into {OUT.relative_to(ROOT)}/")
    return verify() if check else 0


def verify() -> int:
    """Fail on leftover template tokens, missing local files or broken internal links/anchors."""
    errors = []
    href_re = re.compile(r'(?:href|src)="(/[^"#?]*)(?:\?[^"#]*)?(#[^"]*)?"')
    id_cache: dict[Path, set[str]] = {}

    def ids_for(path: Path) -> set[str]:
        if path not in id_cache:
            id_cache[path] = set(re.findall(r'\sid="([^"]+)"', path.read_text(encoding="utf-8")))
        return id_cache[path]

    for page in OUT.rglob("*.html"):
        text = page.read_text(encoding="utf-8")
        if TOKEN.search(text):
            errors.append(f"{page.relative_to(OUT)}: unrendered template token")
        for link, anchor in href_re.findall(text):
            if link.startswith("/api/"):
                continue
            target = OUT / link.lstrip("/")
            if link.endswith("/") or target.is_dir():
                target = target / "index.html"
            if not target.exists():
                errors.append(f"{page.relative_to(OUT)}: broken link {link}")
                continue
            if anchor and target.suffix == ".html":
                frag = anchor[1:]
                if frag and frag not in ids_for(target):
                    errors.append(f"{page.relative_to(OUT)}: missing anchor {link}{anchor}")
        for frag in re.findall(r'href="#([^"]+)"', text):
            if frag not in ids_for(page):
                errors.append(f"{page.relative_to(OUT)}: missing in-page anchor #{frag}")
        for sym in re.findall(r'icons\.svg(?:\?[^"#]*)?#([\w-]+)', text):
            sprite = (OUT / "assets/img/icons.svg").read_text(encoding="utf-8")
            if f'id="{sym}"' not in sprite:
                errors.append(f"{page.relative_to(OUT)}: unknown icon '{sym}'")
    for e in sorted(set(errors)):
        print(f"ERROR {e}", file=sys.stderr)
    if errors:
        print(f"{len(set(errors))} problem(s) found", file=sys.stderr)
        return 1
    print("Checks passed: no broken internal links, anchors, icons or template tokens.")
    return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true", help="verify links and tokens after building")
    sys.exit(build(ap.parse_args().check))
