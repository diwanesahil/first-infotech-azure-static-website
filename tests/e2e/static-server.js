#!/usr/bin/env node
"use strict";

/**
 * Tiny static server for ./public that behaves like Azure Static Web Apps for testing:
 *  - /path/ serves /path/index.html, and /path redirects to /path/ (trailingSlash: "auto")
 *  - unknown paths return 404 with the contents of /404.html
 *  - /api/* returns 503 (no backend locally; tests mock it with page.route)
 * Usage: node tests/e2e/static-server.js [port]
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../../public");
const PORT = Number(process.argv[2] || process.env.PORT || 4173);
const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json",
  ".webmanifest": "application/manifest+json", ".xml": "application/xml", ".txt": "text/plain; charset=utf-8",
};

if (!fs.existsSync(path.join(ROOT, "index.html"))) {
  console.error("public/ is empty. Run `python3 scripts/build.py` first.");
  process.exit(1);
}

function send(res, status, file) {
  res.writeHead(status, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}

http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  let pathname = decodeURIComponent(url.pathname);

  if (pathname.startsWith("/api/")) {
    res.writeHead(503, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "API not available in the local test server." }));
  }

  const resolved = path.normalize(path.join(ROOT, pathname));
  if (!resolved.startsWith(ROOT)) {
    res.writeHead(400);
    return res.end();
  }

  let stat = fs.existsSync(resolved) ? fs.statSync(resolved) : null;
  if (stat && stat.isDirectory()) {
    if (!pathname.endsWith("/")) {
      res.writeHead(301, { Location: `${pathname}/${url.search}` });
      return res.end();
    }
    const index = path.join(resolved, "index.html");
    if (fs.existsSync(index)) return send(res, 200, index);
    stat = null;
  }
  if (stat && stat.isFile()) return send(res, 200, resolved);
  return send(res, 404, path.join(ROOT, "404.html"));
}).listen(PORT, "127.0.0.1", () => console.log(`Serving ${ROOT} at http://127.0.0.1:${PORT}`));
