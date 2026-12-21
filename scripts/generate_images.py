#!/usr/bin/env python3
"""
Regenerate raster brand images (favicon, app icons, social share image) from the SVG logo.

Only needed when the logo or brand colours change. Requires:
  pip install playwright pillow && playwright install chromium
(or set CHROME_PATH to an installed Chrome/Chromium binary).

Outputs into src/assets/img/ and src/static/favicon.ico.
"""
from __future__ import annotations

import io
import json
import os
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
IMG = ROOT / "src" / "assets" / "img"
SITE = json.loads((ROOT / "src" / "site.json").read_text(encoding="utf-8"))
LOGO = (IMG / "logo.svg").read_text(encoding="utf-8")

ICON_HTML = f"""<html><body style="margin:0;background:transparent">
<div style="width:512px;height:512px">{LOGO.replace('<svg ', '<svg width="512" height="512" ', 1)}</div></body></html>"""

OG_HTML = f"""<html><head><style>
  body {{ margin:0; width:1200px; height:630px; font-family: "Segoe UI", system-ui, Arial, sans-serif; color:#fff;
    background: radial-gradient(700px 420px at 88% 10%, rgba(11,116,230,.55), transparent 60%),
                linear-gradient(150deg,#031127,#061b3c 50%,#0a2a5a); position:relative; overflow:hidden; }}
  .grid {{ position:absolute; inset:0; opacity:.25; background-image:linear-gradient(rgba(255,255,255,.06) 1px,transparent 1px),
    linear-gradient(90deg,rgba(255,255,255,.06) 1px,transparent 1px); background-size:48px 48px; }}
  .wrap {{ position:absolute; inset:0; padding:80px 90px; display:flex; flex-direction:column; justify-content:space-between; }}
  .brand {{ display:flex; align-items:center; gap:22px; font-size:34px; font-weight:700; }}
  .brand svg {{ width:76px; height:76px; }}
  h1 {{ font-size:70px; line-height:1.05; margin:0; letter-spacing:-2px; max-width:900px; }}
  h1 span {{ color:#6cd4ff; }}
  .tags {{ display:flex; gap:14px; }}
  .tags div {{ padding:10px 22px; border-radius:999px; border:1px solid rgba(255,255,255,.25); background:rgba(255,255,255,.07); font-size:24px; font-weight:600; color:#dbeafe; }}
</style></head><body><div class="grid"></div><div class="wrap">
  <div class="brand">{LOGO}<span>{SITE['name']}</span></div>
  <h1>Cloud, AI &amp; DevOps <span>services, training</span> and internships</h1>
  <div class="tags"><div>Microsoft Azure</div><div>Terraform</div><div>Kubernetes</div><div>Azure DevOps</div><div>Cloud AI</div></div>
</div></body></html>"""


def main() -> None:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROME_PATH") or None)
        page = browser.new_page(viewport={"width": 512, "height": 512})
        page.set_content(ICON_HTML)
        icon_png = page.screenshot(omit_background=True, clip={"x": 0, "y": 0, "width": 512, "height": 512})
        page.set_viewport_size({"width": 1200, "height": 630})
        page.set_content(OG_HTML)
        og_png = page.screenshot()
        browser.close()

    base = Image.open(io.BytesIO(icon_png)).convert("RGBA")
    base.save(IMG / "icon-512.png", optimize=True)
    base.resize((192, 192), Image.LANCZOS).save(IMG / "icon-192.png", optimize=True)
    # Apple touch icons should not be transparent.
    touch = Image.new("RGBA", (180, 180), "#061b3c")
    touch.alpha_composite(base.resize((180, 180), Image.LANCZOS))
    touch.convert("RGB").save(IMG / "apple-touch-icon.png", optimize=True)
    base.save(ROOT / "src" / "static" / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    Image.open(io.BytesIO(og_png)).convert("RGB").save(IMG / "og-image.png", optimize=True)
    print("Generated icon-512.png, icon-192.png, apple-touch-icon.png, favicon.ico, og-image.png")


if __name__ == "__main__":
    main()
