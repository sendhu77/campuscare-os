"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { start } = require("../server");

async function req(baseUrl, pathname, { method = "GET", body, cookie = "" } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers["Cookie"] = cookie;
  const res = await fetch(baseUrl + pathname, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const setCookie = res.headers.get("set-cookie") || "";
  const data = await res.json();
  return { status: res.status, data, cookie: setCookie.split(";")[0] };
}

test("CampusCare v5.4 role-based login & full workflow smoke test", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-v54-"));
  const srv = await start({ port: 0, quiet: true, dataDir: tmpDir });
  const base = `http://127.0.0.1:${srv.port}`;

  try {
    // Reject admin login if wrong role button selected
    const wrongRole = await req(base, "/api/auth/login", {
      method: "POST",
      body: { email: "admin@campus.edu", password: "admin123", role: "student" }
    });
    assert.equal(wrongRole.status, 403);

    // Admin login with role: "admin"
    const adm = await req(base, "/api/auth/login", {
      method: "POST",
      body: { email: "admin@campus.edu", password: "admin123", role: "admin" }
    });
    assert.equal(adm.status, 200);

    const bRes = await req(base, "/api/setup/buildings", {
      method: "POST",
      cookie: adm.cookie,
      body: { id: "A Block", name: "Admin Block" }
    });
    assert.equal(bRes.status, 201);

    const rRes = await req(base, "/api/setup/rooms", {
      method: "POST",
      cookie: adm.cookie,
      body: { building_id: "A-BLOCK", code: "A-101", floor: 1, name: "Office 101" }
    });
    assert.equal(rRes.status, 201);

    const tRes = await req(base, "/api/setup/technicians", {
      method: "POST",
      cookie: adm.cookie,
      body: { name: "Suresh Kumar", email: "suresh@campus.edu", password: "tech123", specialty: "Electrical & HVAC / AC" }
    });
    assert.equal(tRes.status, 201);

    // Student registers & reports
    const stu = await req(base, "/api/auth/register", {
      method: "POST",
      body: { name: "Karthik S", email: "karthik@campus.edu", password: "student123", department: "B.Tech CSE" }
    });
    assert.equal(stu.status, 201);

    const created = await req(base, "/api/tickets", {
      method: "POST",
      cookie: stu.cookie,
      body: { title: "Ceiling fan not spinning", category: "Electrical", priority: "Medium", room_code: "A-101" }
    });
    assert.equal(created.status, 201);
    const ticketId = created.data.ticket.id;

    // Auto-assign & Technician sign in via role: "technician"
    await req(base, "/api/tickets/auto-assign", { method: "POST", cookie: adm.cookie });

    const techLogin = await req(base, "/api/auth/login", {
      method: "POST",
      body: { email: "suresh@campus.edu", password: "tech123", role: "technician" }
    });
    assert.equal(techLogin.status, 200);

    await req(base, `/api/tickets/${ticketId}`, { method: "PATCH", cookie: techLogin.cookie, body: { action: "start" } });
    const resolved = await req(base, `/api/tickets/${ticketId}`, {
      method: "PATCH",
      cookie: techLogin.cookie,
      body: { action: "resolve", resolution_notes: "Replaced capacitor" }
    });
    assert.equal(resolved.data.ticket.status, "Resolved");
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
