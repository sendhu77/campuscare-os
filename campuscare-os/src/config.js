"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const isProd = process.env.NODE_ENV === "production";
const dataDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, "..", "data"));
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(path.join(dataDir, "uploads"), { recursive: true });

function getSessionSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    return process.env.SESSION_SECRET.trim();
  }
  const secretFile = path.join(dataDir, ".session_secret");
  if (fs.existsSync(secretFile)) {
    return fs.readFileSync(secretFile, "utf8").trim();
  }
  const secret = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(secretFile, secret, { mode: 0o600 });
  return secret;
}

module.exports = {
  isProd,
  port: Number(process.env.PORT || 3000),
  dataDir,
  sessionSecret: getSessionSecret(),
  adminEmail: (process.env.ADMIN_EMAIL || "admin@campus.edu").trim().toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || "admin123",
  maxUploadBytes: 6 * 1024 * 1024
};
