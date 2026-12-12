"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const cfg = require("./config");

const { DatabaseSync } = require("node:sqlite");

const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('student', 'technician', 'admin')),
  specialty TEXT NOT NULL DEFAULT 'General',
  department TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS buildings (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
  code TEXT PRIMARY KEY,
  building_id TEXT NOT NULL REFERENCES buildings(id),
  floor INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'Medium' CHECK(priority IN ('Low', 'Medium', 'High')),
  status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'In Progress', 'Resolved')),
  room_code TEXT NOT NULL REFERENCES rooms(code),
  building_id TEXT NOT NULL REFERENCES buildings(id),
  reporter_id INTEGER REFERENCES users(id),
  reporter_name TEXT NOT NULL,
  assigned_to INTEGER REFERENCES users(id),
  photo_before TEXT DEFAULT '',
  photo_after TEXT DEFAULT '',
  upvotes INTEGER NOT NULL DEFAULT 1,
  rating INTEGER DEFAULT NULL CHECK(rating IS NULL OR (rating >= 1 AND rating <= 5)),
  resolution_notes TEXT DEFAULT '',
  resolved_at TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ticket_upvotes (
  ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (ticket_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
CREATE INDEX IF NOT EXISTS idx_tickets_assigned ON tickets(assigned_to);
CREATE INDEX IF NOT EXISTS idx_tickets_reporter ON tickets(reporter_id);
`;

function getCols(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
}

function migrateIfLegacy(db) {
  const bCols = getCols(db, "buildings");
  const rCols = getCols(db, "rooms");
  const uCols = getCols(db, "users");

  const validBuildings = bCols.length === 2 && bCols.includes("id") && bCols.includes("name");
  const validRooms = rCols.length === 4 && rCols.includes("code") && rCols.includes("building_id") && rCols.includes("floor") && rCols.includes("name");
  const validUsers = uCols.includes("id") && uCols.includes("name") && uCols.includes("email") && uCols.includes("password_hash") && uCols.includes("role") && uCols.includes("specialty") && uCols.includes("department");

  if (!validBuildings || !validRooms || !validUsers) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      DROP TABLE IF EXISTS ticket_upvotes;
      DROP TABLE IF EXISTS ticket_parts;
      DROP TABLE IF EXISTS activity_log;
      DROP TABLE IF EXISTS spare_parts;
      DROP TABLE IF EXISTS settings;
      DROP TABLE IF EXISTS requests;
      DROP TABLE IF EXISTS tickets;
      DROP TABLE IF EXISTS rooms;
      DROP TABLE IF EXISTS buildings;
      DROP TABLE IF EXISTS users;
      PRAGMA foreign_keys = ON;
    `);
    db.exec(SCHEMA_SQL);
    return;
  }

  const tCols = getCols(db, "tickets");
  if (tCols.length && !tCols.includes("rating")) {
    db.exec("ALTER TABLE tickets ADD COLUMN rating INTEGER DEFAULT NULL");
  }
}

function open(customDir) {
  const dir = customDir || cfg.dataDir;
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dir, "uploads"), { recursive: true });
  const db = new DatabaseSync(path.join(dir, "campuscare.sqlite"));
  db.exec(SCHEMA_SQL);
  migrateIfLegacy(db);
  return db;
}

function hashPassword(password) {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString("hex");
    crypto.scrypt(String(password), salt, 64, (err, derived) => {
      if (err) return reject(err);
      resolve(`scrypt$${salt}$${derived.toString("hex")}`);
    });
  });
}

function verifyPassword(password, stored) {
  return new Promise((resolve) => {
    if (!stored || !stored.startsWith("scrypt$")) return resolve(false);
    const [, salt, hashHex] = stored.split("$");
    crypto.scrypt(String(password), salt, 64, (err, derived) => {
      if (err) return resolve(false);
      const a = Buffer.from(hashHex, "hex");
      if (a.length !== derived.length) return resolve(false);
      resolve(crypto.timingSafeEqual(a, derived));
    });
  });
}

function signSession(payload) {
  const data = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", cfg.sessionSecret).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function verifySession(token) {
  if (!token || typeof token !== "string") return null;
  const idx = token.lastIndexOf(".");
  if (idx <= 0) return null;
  const data = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  const expected = crypto.createHmac("sha256", cfg.sessionSecret).update(data).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
    if (parsed.exp && Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

module.exports = {
  SCHEMA_SQL,
  open,
  hashPassword,
  verifyPassword,
  signSession,
  verifySession
};
