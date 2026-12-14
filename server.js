"use strict";
const http = require("http");
const cfg = require("./src/config");
const { open, hashPassword } = require("./src/db");
const { App, hub } = require("./src/http");
const registerRoutes = require("./src/routes");

async function ensureAdmin(db, adminEmail = cfg.adminEmail, adminPassword = cfg.adminPassword) {
  const email = String(adminEmail || "admin@campus.edu").trim().toLowerCase();
  const password = String(adminPassword || "admin123");
  const existing = db.prepare("SELECT id FROM users WHERE role = 'admin'").get();
  if (!existing) {
    db.prepare(
      "INSERT INTO users (name, email, password_hash, role, specialty, department, created_at) VALUES (?, ?, ?, 'admin', 'Administration', 'Campus Estate Office', ?)"
    ).run("Campus Administrator", email, await hashPassword(password), new Date().toISOString());
    console.log(`[setup] Ready with Admin account: ${email}`);
  }
}

async function start({ port = cfg.port, quiet = false, dataDir = cfg.dataDir } = {}) {
  const db = open(dataDir);
  if (db._cloudReady) await db._cloudReady;
  await ensureAdmin(db);

  const app = new App();
  registerRoutes(app, db, { dataDir });

  const server = http.createServer((req, res) => app.handle(req, res));
  await new Promise((resolve) => server.listen(port, "0.0.0.0", resolve));
  const actual = server.address().port;

  if (!quiet) {
    console.log("======================================================");
    console.log(` CampusCare v5.4 running at http://localhost:${actual}`);
    console.log(` Admin Login: ${cfg.adminEmail} / ${cfg.adminPassword}`);
    console.log("======================================================");
  }

  const stop = () =>
    new Promise((resolve) => {
      hub.closeAll();
      server.close(() => {
        try { db.close(); } catch {}
        resolve();
      });
      setTimeout(resolve, 2000).unref();
    });

  return { server, db, port: actual, stop };
}

module.exports = { start };

if (require.main === module) {
  start()
    .then((s) => {
      const shutdown = () => {
        s.stop().then(() => process.exit(0));
        setTimeout(() => process.exit(0), 3000).unref();
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
    })
    .catch((err) => {
      console.error("Failed to start server:", err);
      process.exit(1);
    });
}
