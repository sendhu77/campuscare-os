"use strict";
const fs = require("fs");
const path = require("path");
const cfg = require("./config");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp"
};

class SSEHub {
  constructor() {
    this.clients = new Set();
    this.timer = setInterval(() => {
      for (const res of this.clients) {
        try { res.write(": ping\n\n"); } catch { this.clients.delete(res); }
      }
    }, 25000);
    this.timer.unref();
  }

  subscribe(req, res) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive"
    });
    res.write(`event: connected\ndata: {"ok":true}\n\n`);
    this.clients.add(res);
    req.on("close", () => this.clients.delete(res));
  }

  broadcast(event, payload) {
    const msg = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of this.clients) {
      try { res.write(msg); } catch { this.clients.delete(res); }
    }
  }

  closeAll() {
    clearInterval(this.timer);
    for (const res of this.clients) {
      try { res.end(); } catch {}
    }
    this.clients.clear();
  }
}

const hub = new SSEHub();

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
    }
  }
  return out;
}

function readJson(req, limit = cfg.maxUploadBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error("Payload too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("Invalid JSON"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders
  });
  res.end(JSON.stringify(data));
}

function serveFile(res, filePath) {
  if (!fs.existsSync(filePath)) return false;
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) return false;
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Content-Length": stat.size,
    "Cache-Control": "no-store"
  });
  fs.createReadStream(filePath).pipe(res);
  return true;
}

function compilePattern(pattern) {
  const keys = [];
  const regexStr = pattern
    .replace(/([.+*?=^!:${}()|[\]\\/])/g, (m) => (m === ":" ? ":" : "\\" + m))
    .replace(/:([A-Za-z0-9_]+)/g, (_, key) => {
      keys.push(key);
      return "([^/]+)";
    });
  return { regex: new RegExp("^" + regexStr + "$"), keys };
}

class App {
  constructor() {
    this.routes = [];
    this.publicDir = path.join(__dirname, "..", "public");
  }

  add(method, pattern, handler) {
    const { regex, keys } = compilePattern(pattern);
    this.routes.push({ method: method.toUpperCase(), regex, keys, handler });
  }

  get(p, h) { this.add("GET", p, h); }
  post(p, h) { this.add("POST", p, h); }
  patch(p, h) { this.add("PATCH", p, h); }
  delete(p, h) { this.add("DELETE", p, h); }

  async handle(req, res) {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const pathname = decodeURIComponent(url.pathname);
    const method = req.method.toUpperCase();

    const ctx = {
      req,
      res,
      pathname,
      params: {},
      cookies: parseCookies(req),
      json: (data, status = 200, headers = {}) => sendJson(res, status, data, headers),
      readJson: () => readJson(req)
    };

    try {
      for (const r of this.routes) {
        if (r.method !== method) continue;
        const m = r.regex.exec(pathname);
        if (!m) continue;
        r.keys.forEach((k, i) => { ctx.params[k] = decodeURIComponent(m[i + 1]); });
        await r.handler(ctx);
        return;
      }

      if (method === "GET") {
        const clean = pathname === "/" ? "/index.html" : pathname;
        const target = path.resolve(this.publicDir, "." + clean);
        if (target.startsWith(this.publicDir) && serveFile(res, target)) return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      const status = err.status || 500;
      if (status >= 500) console.error("[http]", method, pathname, err);
      if (!res.headersSent) {
        sendJson(res, status, { error: err.message || "Server error" });
      }
    }
  }
}

module.exports = { App, hub, serveFile };
