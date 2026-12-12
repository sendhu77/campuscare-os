"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const cfg = require("./config");
const { hashPassword, verifyPassword, signSession, verifySession } = require("./db");
const { hub, serveFile } = require("./http");

const VALID_CATEGORIES = ["Electrical", "Plumbing", "HVAC / AC", "IT / Projector", "Furniture", "Cleaning"];
const VALID_PRIORITIES = ["Low", "Medium", "High"];

function normalizeCode(raw, maxLen = 20) {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "-")
    .replace(/[^A-Z0-9_-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, maxLen);
}

function savePhoto(dataUrl, uploadDir, prefix = "img") {
  if (!dataUrl || typeof dataUrl !== "string") return "";
  if (dataUrl.startsWith("/uploads/")) return dataUrl;
  const m = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(dataUrl.trim());
  if (!m) return "";
  const ext = m[1] === "jpeg" ? "jpg" : m[1];
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > 4.5 * 1024 * 1024) {
    throw Object.assign(new Error("Image must be under 4.5 MB"), { status: 413 });
  }
  const fname = `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString("hex")}.${ext}`;
  fs.mkdirSync(uploadDir, { recursive: true });
  fs.writeFileSync(path.join(uploadDir, fname), buf);
  return `/uploads/${fname}`;
}

function safeUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    specialty: u.specialty,
    department: u.department || ""
  };
}

function hydrateTickets(db, rows) {
  if (!rows.length) return [];
  const users = db.prepare("SELECT id, name, specialty FROM users").all();
  const userMap = new Map(users.map((u) => [u.id, u]));
  const rooms = db.prepare("SELECT r.*, b.name AS building_name FROM rooms r JOIN buildings b ON b.id = r.building_id").all();
  const roomMap = new Map(rooms.map((r) => [r.code, r]));

  return rows.map((t) => {
    const tech = t.assigned_to ? userMap.get(t.assigned_to) : null;
    const room = roomMap.get(t.room_code) || {};
    return {
      ...t,
      assignee_name: tech ? tech.name : "",
      assignee_specialty: tech ? tech.specialty : "",
      building_name: room.building_name || t.building_id,
      room_name: room.name || t.room_code,
      floor: room.floor || 1
    };
  });
}

function categoryMatchesSpecialty(category, specialty) {
  const cat = String(category || "").toLowerCase();
  const spec = String(specialty || "").toLowerCase();
  if (cat.includes("elect") || cat.includes("hvac") || cat.includes("ac")) {
    return spec.includes("elect") || spec.includes("hvac") || spec.includes("ac");
  }
  if (cat.includes("it") || cat.includes("projector")) {
    return spec.includes("it") || spec.includes("projector") || spec.includes("computer") || spec.includes("network");
  }
  if (cat.includes("plumb") || cat.includes("furn") || cat.includes("clean")) {
    return spec.includes("plumb") || spec.includes("furn") || spec.includes("civil") || spec.includes("clean");
  }
  return false;
}

function pickBestTechnician(db, category) {
  const techs = db.prepare("SELECT id, name, specialty FROM users WHERE role = 'technician'").all();
  if (!techs.length) return null;

  const loads = db
    .prepare("SELECT assigned_to, COUNT(*) AS c FROM tickets WHERE status != 'Resolved' AND assigned_to IS NOT NULL GROUP BY assigned_to")
    .all();
  const loadMap = new Map(loads.map((r) => [r.assigned_to, Number(r.c)]));

  const matched = techs.filter((t) => categoryMatchesSpecialty(category, t.specialty));
  const pool = matched.length ? matched : techs;

  pool.sort((a, b) => (loadMap.get(a.id) || 0) - (loadMap.get(b.id) || 0));
  return pool[0];
}

module.exports = function registerRoutes(app, db, opts = {}) {
  const uploadDir = path.join(opts.dataDir || cfg.dataDir, "uploads");

  function getAuthUser(ctx) {
    const payload = verifySession(ctx.cookies.cc_session);
    if (!payload || !payload.uid) return null;
    return db.prepare("SELECT * FROM users WHERE id = ?").get(payload.uid) || null;
  }

  function requireAuth(ctx, roles = null) {
    const user = getAuthUser(ctx);
    if (!user) throw Object.assign(new Error("Session expired — please sign in again"), { status: 401 });
    if (roles && !roles.includes(user.role)) {
      throw Object.assign(new Error("Permission denied"), { status: 403 });
    }
    return user;
  }

  function setCookie(res, token) {
    res.setHeader("Set-Cookie", `cc_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 86400}`);
  }

  function getCatalog() {
    return {
      buildings: db.prepare("SELECT * FROM buildings ORDER BY name ASC").all(),
      rooms: db.prepare("SELECT * FROM rooms ORDER BY building_id ASC, code ASC").all(),
      technicians: db.prepare("SELECT id, name, email, specialty FROM users WHERE role = 'technician' ORDER BY name ASC").all()
    };
  }

  app.get("/api/events", (ctx) => hub.subscribe(ctx.req, ctx.res));

  app.get("/uploads/:file", (ctx) => {
    const full = path.join(uploadDir, path.basename(ctx.params.file));
    if (!serveFile(ctx.res, full)) ctx.json({ error: "Not found" }, 404);
  });

  app.get("/api/bootstrap", (ctx) => {
    const user = getAuthUser(ctx);
    const catalog = getCatalog();

    let rows = [];
    if (user) {
      if (user.role === "technician") {
        rows = db.prepare("SELECT * FROM tickets WHERE assigned_to = ? ORDER BY id DESC").all(user.id);
      } else {
        rows = db.prepare("SELECT * FROM tickets ORDER BY id DESC").all();
      }
    }

    ctx.json({
      user: safeUser(user),
      ...catalog,
      tickets: hydrateTickets(db, rows)
    });
  });

  // --- AUTH ---
  app.post("/api/auth/login", async (ctx) => {
    const body = await ctx.readJson();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const expectedRole = String(body.role || "").trim().toLowerCase();

    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return ctx.json({ error: "Invalid email or password" }, 401);
    }

    if (expectedRole && ["admin", "student", "technician"].includes(expectedRole) && user.role !== expectedRole) {
      const label = { admin: "Admin", student: "Student", technician: "Technician" }[user.role] || user.role;
      return ctx.json({ error: `This email belongs to a ${label} account. Please select the "${label}" button above.` }, 403);
    }

    setCookie(ctx.res, signSession({ uid: user.id, exp: Date.now() + 7 * 86400000 }));
    ctx.json({ user: safeUser(user) });
  });

  app.post("/api/auth/register", async (ctx) => {
    const body = await ctx.readJson();
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const department = String(body.department || "Student").trim();

    if (name.length < 2) return ctx.json({ error: "Please enter your full name" }, 400);
    if (!email.includes("@")) return ctx.json({ error: "Please enter a valid email" }, 400);
    if (password.length < 6) return ctx.json({ error: "Password must be at least 6 characters" }, 400);
    if (db.prepare("SELECT id FROM users WHERE email = ?").get(email)) {
      return ctx.json({ error: "Email is already registered" }, 409);
    }

    const res = db
      .prepare("INSERT INTO users (name, email, password_hash, role, specialty, department, created_at) VALUES (?, ?, ?, 'student', 'General', ?, ?)")
      .run(name, email, await hashPassword(password), department, new Date().toISOString());

    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(Number(res.lastInsertRowid));
    setCookie(ctx.res, signSession({ uid: user.id, exp: Date.now() + 7 * 86400000 }));
    ctx.json({ user: safeUser(user) }, 201);
  });

  app.post("/api/auth/logout", (ctx) => {
    ctx.res.setHeader("Set-Cookie", "cc_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    ctx.json({ ok: true });
  });

  // --- ADMIN SETUP: BUILDINGS, ROOMS & TECHNICIANS ---
  app.post("/api/setup/buildings", async (ctx) => {
    requireAuth(ctx, ["admin"]);
    const body = await ctx.readJson();
    const name = String(body.name || "").trim();
    const id = normalizeCode(body.id || name, 18);

    if (!id) return ctx.json({ error: "Enter a Short Block ID (e.g. A-BLOCK, CSE)" }, 400);
    if (name.length < 2) return ctx.json({ error: "Enter the Building Full Name" }, 400);
    if (db.prepare("SELECT id FROM buildings WHERE id = ?").get(id)) {
      return ctx.json({ error: `Building ID "${id}" already exists` }, 409);
    }
    db.prepare("INSERT INTO buildings (id, name) VALUES (?, ?)").run(id, name);
    const catalog = getCatalog();
    hub.broadcast("catalog_updated", catalog);
    ctx.json({ ...catalog, created_id: id }, 201);
  });

  app.delete("/api/setup/buildings/:id", (ctx) => {
    requireAuth(ctx, ["admin"]);
    const id = ctx.params.id.toUpperCase();
    const hasRooms = db.prepare("SELECT COUNT(*) AS c FROM rooms WHERE building_id = ?").get(id).c;
    if (hasRooms > 0) return ctx.json({ error: "Remove the rooms inside this building first" }, 400);
    db.prepare("DELETE FROM buildings WHERE id = ?").run(id);
    const catalog = getCatalog();
    hub.broadcast("catalog_updated", catalog);
    ctx.json(catalog);
  });

  app.post("/api/setup/rooms", async (ctx) => {
    requireAuth(ctx, ["admin"]);
    const body = await ctx.readJson();
    const code = normalizeCode(body.code, 22);
    const buildingId = String(body.building_id || "").trim().toUpperCase();
    const floor = Math.max(0, Math.min(30, Number(body.floor || 1)));
    const name = String(body.name || "").trim();

    if (!code) return ctx.json({ error: "Enter a Room Code (e.g. A-101, CSE-LAB1)" }, 400);
    if (!db.prepare("SELECT id FROM buildings WHERE id = ?").get(buildingId)) {
      return ctx.json({ error: "Select a valid building first" }, 400);
    }
    if (name.length < 2) return ctx.json({ error: "Enter the Room or Lab Name" }, 400);
    if (db.prepare("SELECT code FROM rooms WHERE code = ?").get(code)) {
      return ctx.json({ error: `Room "${code}" already exists` }, 409);
    }

    db.prepare("INSERT INTO rooms (code, building_id, floor, name) VALUES (?, ?, ?, ?)").run(code, buildingId, floor, name);
    const catalog = getCatalog();
    hub.broadcast("catalog_updated", catalog);
    ctx.json({ ...catalog, created_code: code }, 201);
  });

  app.delete("/api/setup/rooms/:code", (ctx) => {
    requireAuth(ctx, ["admin"]);
    const code = ctx.params.code.toUpperCase();
    const hasTickets = db.prepare("SELECT COUNT(*) AS c FROM tickets WHERE room_code = ?").get(code).c;
    if (hasTickets > 0) return ctx.json({ error: "Cannot remove a room that has existing complaints" }, 400);
    db.prepare("DELETE FROM rooms WHERE code = ?").run(code);
    const catalog = getCatalog();
    hub.broadcast("catalog_updated", catalog);
    ctx.json(catalog);
  });

  app.post("/api/setup/technicians", async (ctx) => {
    requireAuth(ctx, ["admin"]);
    const body = await ctx.readJson();
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "").trim();
    const specialty = String(body.specialty || "General Maintenance").trim();

    if (name.length < 2) return ctx.json({ error: "Enter technician's full name" }, 400);
    if (!email.includes("@")) return ctx.json({ error: "Enter a valid email address" }, 400);
    if (password.length < 4) return ctx.json({ error: "Password must be at least 4 characters" }, 400);
    if (db.prepare("SELECT id FROM users WHERE email = ?").get(email)) {
      return ctx.json({ error: "An account with this email already exists" }, 409);
    }

    db.prepare(
      "INSERT INTO users (name, email, password_hash, role, specialty, department, created_at) VALUES (?, ?, ?, 'technician', ?, 'Maintenance', ?)"
    ).run(name, email, await hashPassword(password), specialty, new Date().toISOString());

    const catalog = getCatalog();
    hub.broadcast("catalog_updated", catalog);
    ctx.json(catalog, 201);
  });

  app.delete("/api/setup/technicians/:id", (ctx) => {
    requireAuth(ctx, ["admin"]);
    const id = Number(ctx.params.id);
    db.prepare("UPDATE tickets SET assigned_to = NULL WHERE assigned_to = ?").run(id);
    db.prepare("DELETE FROM users WHERE id = ? AND role = 'technician'").run(id);
    const catalog = getCatalog();
    hub.broadcast("catalog_updated", catalog);
    ctx.json(catalog);
  });

  // --- TICKETS ---
  app.post("/api/tickets", async (ctx) => {
    const user = requireAuth(ctx);
    const body = await ctx.readJson();

    const title = String(body.title || "").trim();
    const description = String(body.description || "").trim();
    const category = VALID_CATEGORIES.includes(body.category) ? body.category : "Electrical";
    const priority = VALID_PRIORITIES.includes(body.priority) ? body.priority : "Medium";
    const roomCode = String(body.room_code || "").trim();

    if (title.length < 4) return ctx.json({ error: "Please enter a short issue title" }, 400);
    const room = db.prepare("SELECT * FROM rooms WHERE code = ?").get(roomCode);
    if (!room) return ctx.json({ error: "Please select a valid room" }, 400);

    const photoBefore = savePhoto(body.photo_before, uploadDir, "before");
    const maxId = db.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM tickets").get().m;
    const code = `CMP-${101 + Number(maxId)}`;
    const now = new Date().toISOString();

    const res = db
      .prepare(`
        INSERT INTO tickets (
          code, title, description, category, priority, status, room_code, building_id,
          reporter_id, reporter_name, photo_before, upvotes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'Pending', ?, ?, ?, ?, ?, 1, ?, ?)
      `)
      .run(code, title, description || title, category, priority, room.code, room.building_id, user.id, user.name, photoBefore, now, now);

    const ticket = hydrateTickets(db, [db.prepare("SELECT * FROM tickets WHERE id = ?").get(Number(res.lastInsertRowid))])[0];
    hub.broadcast("ticket_created", { ticket });
    ctx.json({ ticket }, 201);
  });

  app.post("/api/tickets/auto-assign", (ctx) => {
    requireAuth(ctx, ["admin"]);
    const unassigned = db
      .prepare("SELECT * FROM tickets WHERE assigned_to IS NULL AND status != 'Resolved' ORDER BY id ASC")
      .all();

    if (!unassigned.length) {
      return ctx.json({ assigned_count: 0, tickets: [] });
    }

    const now = new Date().toISOString();
    const updatedTickets = [];

    for (const row of unassigned) {
      const bestTech = pickBestTechnician(db, row.category);
      if (!bestTech) continue;
      db.prepare("UPDATE tickets SET assigned_to = ?, updated_at = ? WHERE id = ?").run(bestTech.id, now, row.id);
      const hydrated = hydrateTickets(db, [db.prepare("SELECT * FROM tickets WHERE id = ?").get(row.id)])[0];
      updatedTickets.push(hydrated);
      hub.broadcast("ticket_updated", { ticket: hydrated });
    }

    ctx.json({ assigned_count: updatedTickets.length, tickets: updatedTickets });
  });

  app.post("/api/tickets/:id/metoo", (ctx) => {
    const user = requireAuth(ctx);
    const id = Number(ctx.params.id);
    const ticket = db.prepare("SELECT * FROM tickets WHERE id = ?").get(id);
    if (!ticket) return ctx.json({ error: "Issue not found" }, 404);
    if (ticket.status === "Resolved") return ctx.json({ error: "Issue is already resolved" }, 400);

    const exists = db.prepare("SELECT 1 FROM ticket_upvotes WHERE ticket_id = ? AND user_id = ?").get(id, user.id);
    if (exists) return ctx.json({ error: "You already confirmed this issue" }, 409);

    const upvotes = Number(ticket.upvotes) + 1;
    const priority = upvotes >= 4 ? "High" : ticket.priority;
    const now = new Date().toISOString();

    db.prepare("INSERT INTO ticket_upvotes (ticket_id, user_id, created_at) VALUES (?, ?, ?)").run(id, user.id, now);
    db.prepare("UPDATE tickets SET upvotes = ?, priority = ?, updated_at = ? WHERE id = ?").run(upvotes, priority, now, id);

    const updated = hydrateTickets(db, [db.prepare("SELECT * FROM tickets WHERE id = ?").get(id)])[0];
    hub.broadcast("ticket_updated", { ticket: updated });
    ctx.json({ ticket: updated });
  });

  app.patch("/api/tickets/:id", async (ctx) => {
    const user = requireAuth(ctx);
    const id = Number(ctx.params.id);
    const ticket = db.prepare("SELECT * FROM tickets WHERE id = ?").get(id);
    if (!ticket) return ctx.json({ error: "Ticket not found" }, 404);

    const body = await ctx.readJson();
    const now = new Date().toISOString();

    if (body.action === "assign") {
      if (user.role !== "admin") return ctx.json({ error: "Admin only" }, 403);
      const techId = body.assigned_to ? Number(body.assigned_to) : null;
      db.prepare("UPDATE tickets SET assigned_to = ?, updated_at = ? WHERE id = ?").run(techId, now, id);
    } else if (body.action === "start") {
      if (user.role === "student") return ctx.json({ error: "Forbidden" }, 403);
      db.prepare("UPDATE tickets SET status = 'In Progress', updated_at = ? WHERE id = ?").run(now, id);
    } else if (body.action === "resolve") {
      if (user.role === "student") return ctx.json({ error: "Forbidden" }, 403);
      const notes = String(body.resolution_notes || "").trim();
      const photoAfter = body.photo_after ? savePhoto(body.photo_after, uploadDir, "after") : ticket.photo_after;
      db.prepare(
        "UPDATE tickets SET status = 'Resolved', resolution_notes = ?, photo_after = ?, resolved_at = ?, updated_at = ? WHERE id = ?"
      ).run(notes || "Issue resolved and verified.", photoAfter, now, now, id);
    } else if (body.action === "rate") {
      if (ticket.status !== "Resolved") {
        return ctx.json({ error: "You can only rate resolved issues" }, 400);
      }
      if (user.role === "student" && ticket.reporter_id !== user.id) {
        return ctx.json({ error: "You can only rate your own reported issues" }, 403);
      }
      const stars = Math.round(Number(body.rating));
      if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
        return ctx.json({ error: "Rating must be between 1 and 5 stars" }, 400);
      }
      db.prepare("UPDATE tickets SET rating = ?, updated_at = ? WHERE id = ?").run(stars, now, id);
    } else if (user.role === "admin" && body.priority) {
      const p = VALID_PRIORITIES.includes(body.priority) ? body.priority : ticket.priority;
      db.prepare("UPDATE tickets SET priority = ?, updated_at = ? WHERE id = ?").run(p, now, id);
    } else {
      return ctx.json({ error: "Invalid action" }, 400);
    }

    const updated = hydrateTickets(db, [db.prepare("SELECT * FROM tickets WHERE id = ?").get(id)])[0];
    hub.broadcast("ticket_updated", { ticket: updated });
    ctx.json({ ticket: updated });
  });

  app.delete("/api/tickets/:id", (ctx) => {
    requireAuth(ctx, ["admin"]);
    const id = Number(ctx.params.id);
    db.prepare("DELETE FROM tickets WHERE id = ?").run(id);
    hub.broadcast("ticket_deleted", { id });
    ctx.json({ ok: true });
  });
};
