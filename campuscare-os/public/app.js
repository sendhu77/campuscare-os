(function () {
  "use strict";

  const CATEGORIES = [
    { id: "Electrical", color: "#D97706", icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>` },
    { id: "Plumbing", color: "#0284C7", icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg>` },
    { id: "HVAC / AC", color: "#0891B2", icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93L4.93 19.07"/></svg>` },
    { id: "IT / Projector", color: "#7C3AED", icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>` },
    { id: "Furniture", color: "#B45309", icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 9V6a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v3"/><path d="M3 11v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5a2 2 0 0 0-4 0v2H7v-2a2 2 0 0 0-4 0Z"/><path d="M5 18v2M19 18v2"/></svg>` },
    { id: "Cleaning", color: "#059669", icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3z"/></svg>` }
  ];

  const state = {
    user: null,
    buildings: [],
    rooms: [],
    technicians: [],
    tickets: [],
    theme: localStorage.getItem("cc_theme") || "light",
    live: false,
    authRole: "admin", // "admin" | "student" | "technician"
    studentAuthMode: "login", // "login" | "register"
    adminTab: "queue",
    setupBuildingId: "",
    setupNotice: null,
    studentFilter: "ALL",
    adminFilters: { q: "", status: "ALL", building: "ALL", techId: "ALL" },
    drawerTicketId: null,
    printTicketId: null,
    draft: {
      building_id: "",
      room_code: "",
      category: "Electrical",
      priority: "Medium",
      title: "",
      description: "",
      photo_before: ""
    },
    techPhotos: {},
    stream: null
  };

  function esc(v) {
    return String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function initials(name) {
    return String(name || "U")
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0] || "")
      .join("")
      .toUpperCase();
  }

  function timeAgo(iso) {
    if (!iso) return "";
    const sec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (sec < 60) return "Just now";
    if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
    if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
    return `${Math.floor(sec / 86400)}d ago`;
  }

  function catMeta(catId) {
    return CATEGORIES.find((c) => c.id === catId) || CATEGORIES[0];
  }

  function getTechAvgRating(techId) {
    const rated = state.tickets.filter((t) => t.assigned_to === techId && Number(t.rating) >= 1);
    if (!rated.length) return null;
    const sum = rated.reduce((acc, t) => acc + Number(t.rating), 0);
    return (sum / rated.length).toFixed(1);
  }

  function syncDraftSelections() {
    if (state.buildings.length && !state.buildings.some((b) => b.id === state.draft.building_id)) {
      state.draft.building_id = state.buildings[0].id;
    } else if (!state.buildings.length) {
      state.draft.building_id = "";
    }
    if (state.buildings.length && !state.buildings.some((b) => b.id === state.setupBuildingId)) {
      state.setupBuildingId = state.buildings[0].id;
    } else if (!state.buildings.length) {
      state.setupBuildingId = "";
    }
    const validRooms = state.rooms.filter((r) => r.building_id === state.draft.building_id);
    if (validRooms.length && !validRooms.some((r) => r.code === state.draft.room_code)) {
      state.draft.room_code = validRooms[0].code;
    } else if (!validRooms.length) {
      state.draft.room_code = "";
    }
  }

  function toast(msg, type = "") {
    const root = document.getElementById("toast-root");
    if (!root) return;
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    root.appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  async function api(url, opts = {}) {
    const headers = {};
    let body = opts.body;
    if (body && typeof body === "object") {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(body);
    }
    const res = await fetch(url, { method: opts.method || "GET", headers, body, credentials: "same-origin" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function applyTheme(t) {
    state.theme = t === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    localStorage.setItem("cc_theme", state.theme);
  }

  function statusBadge(s) {
    const cls = s === "Resolved" ? "badge-resolved" : s === "In Progress" ? "badge-progress" : "badge-pending";
    return `<span class="badge ${cls}"><span class="badge-dot"></span>${esc(s)}</span>`;
  }

  function priorityBadge(p) {
    const cls = p === "High" ? "badge-high" : p === "Low" ? "badge-low" : "badge-medium";
    return `<span class="badge ${cls}">${esc(p)}</span>`;
  }

  function stopCamera() {
    if (state.stream) {
      state.stream.getTracks().forEach((t) => t.stop());
      state.stream = null;
    }
  }

  // Real-time SSE listener
  function connectLive() {
    const es = new EventSource("/api/events");
    es.addEventListener("connected", () => {
      state.live = true;
      render();
    });
    es.addEventListener("catalog_updated", (e) => {
      const cat = JSON.parse(e.data);
      state.buildings = cat.buildings || [];
      state.rooms = cat.rooms || [];
      state.technicians = cat.technicians || [];
      syncDraftSelections();
      render();
    });
    es.addEventListener("ticket_created", (e) => {
      const { ticket } = JSON.parse(e.data);
      if (state.user && state.user.role === "technician" && ticket.assigned_to !== state.user.id) return;
      if (!state.tickets.some((t) => t.id === ticket.id)) {
        state.tickets.unshift(ticket);
        toast(`New issue reported: ${ticket.code} (${ticket.room_code})`);
        render();
      }
    });
    es.addEventListener("ticket_updated", (e) => {
      const { ticket } = JSON.parse(e.data);
      const idx = state.tickets.findIndex((t) => t.id === ticket.id);
      if (state.user && state.user.role === "technician" && ticket.assigned_to !== state.user.id) {
        if (idx >= 0) state.tickets.splice(idx, 1);
      } else if (idx >= 0) {
        state.tickets[idx] = ticket;
      } else if (state.user && state.user.role === "technician" && ticket.assigned_to === state.user.id) {
        state.tickets.unshift(ticket);
        toast(`New task assigned to you: ${ticket.code}`);
      }
      render();
    });
    es.addEventListener("ticket_deleted", (e) => {
      const { id } = JSON.parse(e.data);
      state.tickets = state.tickets.filter((t) => t.id !== id);
      if (state.drawerTicketId === id) state.drawerTicketId = null;
      render();
    });
    es.onerror = () => {
      state.live = false;
    };
  }

  async function loadData() {
    const data = await api("/api/bootstrap");
    state.user = data.user;
    state.buildings = data.buildings || [];
    state.rooms = data.rooms || [];
    state.technicians = data.technicians || [];
    state.tickets = data.tickets || [];
    syncDraftSelections();
    if (state.user && state.user.role === "admin" && state.buildings.length === 0) {
      state.adminTab = "setup";
    }
  }

  // --- Direct Setup Action Handlers ---
  async function handleAddBuilding() {
    const idEl = document.getElementById("inp-bldg-id");
    const nameEl = document.getElementById("inp-bldg-name");
    const id = idEl ? idEl.value.trim() : "";
    const name = nameEl ? nameEl.value.trim() : "";
    if (!id || !name) {
      state.setupNotice = { type: "error", text: "Please fill in both Short Block ID and Building Full Name." };
      render();
      return;
    }
    const res = await api("/api/setup/buildings", { method: "POST", body: { id, name } });
    state.buildings = res.buildings;
    state.setupBuildingId = res.created_id;
    syncDraftSelections();
    state.setupNotice = { type: "success", text: `Building "${res.created_id}" (${name}) added! Step 2 is now unlocked.` };
    toast("Building added!", "ok");
    render();
  }

  async function handleAddRoom() {
    const bEl = document.getElementById("inp-room-bldg");
    const codeEl = document.getElementById("inp-room-code");
    const floorEl = document.getElementById("inp-room-floor");
    const nameEl = document.getElementById("inp-room-name");
    const building_id = bEl ? bEl.value : "";
    const code = codeEl ? codeEl.value.trim() : "";
    const floor = floorEl ? Number(floorEl.value || 1) : 1;
    const name = nameEl ? nameEl.value.trim() : "";
    if (!building_id || !code || !name) {
      state.setupNotice = { type: "error", text: "Please enter Room Code and Room / Lab Name." };
      render();
      return;
    }
    const res = await api("/api/setup/rooms", { method: "POST", body: { building_id, code, floor, name } });
    state.rooms = res.rooms;
    state.setupBuildingId = building_id;
    syncDraftSelections();
    state.setupNotice = { type: "success", text: `Room "${res.created_code}" (${name}) added!` };
    toast("Room added!", "ok");
    render();
  }

  async function handleAddTechnician() {
    const nameEl = document.getElementById("inp-tech-name");
    const emailEl = document.getElementById("inp-tech-email");
    const pwEl = document.getElementById("inp-tech-pw");
    const specEl = document.getElementById("inp-tech-spec");
    const name = nameEl ? nameEl.value.trim() : "";
    const email = emailEl ? emailEl.value.trim() : "";
    const password = pwEl ? pwEl.value.trim() : "";
    const specialty = specEl ? specEl.value : "General Maintenance";
    if (!name || !email || !password) {
      state.setupNotice = { type: "error", text: "Please fill in Technician Name, Email, and Password." };
      render();
      return;
    }
    const res = await api("/api/setup/technicians", { method: "POST", body: { name, email, password, specialty } });
    state.technicians = res.technicians;
    state.setupNotice = { type: "success", text: `Technician "${name}" added!` };
    toast("Technician added!", "ok");
    render();
  }

  // --- Shared Topbar ---
  function renderTopbar() {
    const u = state.user;
    const roleTitle = u ? ({ admin: "Admin Console", technician: "Technician Queue", student: "Student Portal" }[u.role] || u.role) : "";
    return `
      <header class="topbar">
        <div class="brand">
          <div class="brand-mark">CC</div>
          <div>
            <div>CampusCare <span class="badge badge-medium" style="font-size:10px;padding:1px 6px;vertical-align:middle">v5.4</span></div>
            <span class="brand-sub">Smart Campus Maintenance</span>
          </div>
        </div>
        <div class="topbar-right">
          <span class="live-pill"><span class="live-dot"></span> ${state.live ? "Live Sync" : "Connecting"}</span>
          <button type="button" class="btn btn-sm" data-action="toggle-theme">${state.theme === "dark" ? "☀️ Light" : "🌙 Dark"}</button>
          ${u ? `
            <div class="user-chip">
              <div class="avatar">${esc(initials(u.name))}</div>
              <div>
                <strong>${esc(u.name)}</strong>
                <span style="color:var(--ink-3);margin-left:4px">· ${esc(roleTitle)}</span>
              </div>
            </div>
            <button type="button" class="btn btn-sm" data-action="logout">Sign Out</button>
          ` : ""}
        </div>
      </header>
    `;
  }

  // --- Login Page with 3 Separate Role Buttons (Admin / Student / Technician) ---
  function renderAuth() {
    const role = state.authRole; // "admin" | "student" | "technician"
    const isStudentRegister = role === "student" && state.studentAuthMode === "register";

    const titles = {
      admin: {
        heading: "Admin Console Sign In",
        sub: "Manage campus buildings, rooms, technicians & live dispatch",
        btn: "Sign In as Admin →",
        placeholderEmail: "admin@campus.edu"
      },
      student: {
        heading: isStudentRegister ? "Student Registration" : "Student Portal Sign In",
        sub: isStudentRegister ? "Create your student account to report issues" : "Report campus faults and track repair progress live",
        btn: isStudentRegister ? "Create Student Account →" : "Sign In as Student →",
        placeholderEmail: "student@campus.edu"
      },
      technician: {
        heading: "Technician Queue Sign In",
        sub: "Access your assigned maintenance tasks & update repair status",
        btn: "Sign In as Technician →",
        placeholderEmail: "tech@campus.edu"
      }
    }[role];

    return `
      <div class="auth-split">
        <section class="auth-side">
          <div class="brand" style="color:#fff">
            <div class="brand-mark">CC</div>
            <div>
              <div style="font-size:17px">CampusCare</div>
              <span class="brand-sub" style="color:#93C5FD">Facility Maintenance Portal</span>
            </div>
          </div>

          <div>
            <h1>Report Campus Issues & Track Repairs in Real Time.</h1>
            <p>
              A clean, fast maintenance workflow connecting students, technicians, and campus administrators on one live system.
            </p>
            <div class="auth-points">
              <div class="auth-point">
                <strong>1. Admin Configures Campus</strong>
                <span>Sign in as Admin to add your college's Buildings, Rooms, and Technicians.</span>
              </div>
              <div class="auth-point">
                <strong>2. Students Sign Up & Report</strong>
                <span>Students register their own accounts and submit issues with live camera photos.</span>
              </div>
              <div class="auth-point">
                <strong>3. Real-Time Dispatch & Ratings</strong>
                <span>Auto-assign by specialty, print technician work slips, and collect 5-star ratings.</span>
              </div>
            </div>
          </div>

          <div style="font-size:12px;color:#93C5FD">Built with HTML, CSS, JavaScript & Node.js</div>
        </section>

        <section class="auth-main">
          <div class="auth-card">
            <div style="display:flex;align-items:center;justify-content:space-between">
              <div>
                <h2 style="margin:0;font-size:20px">${titles.heading}</h2>
                <p style="margin:3px 0 0;font-size:12px;color:var(--ink-3)">${titles.sub}</p>
              </div>
              <button type="button" class="btn btn-sm" data-action="toggle-theme">${state.theme === "dark" ? "☀️" : "🌙"}</button>
            </div>

            <!-- 3 Separate Role Buttons: Admin | Student | Technician -->
            <div class="role-grid" role="tablist" aria-label="Select Login Role">
              <button type="button" class="role-btn ${role === "admin" ? "active" : ""}" data-action="select-role" data-role="admin">
                <span class="role-icon">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
                </span>
                <span>Admin</span>
              </button>

              <button type="button" class="role-btn ${role === "student" ? "active" : ""}" data-action="select-role" data-role="student">
                <span class="role-icon">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/></svg>
                </span>
                <span>Student</span>
              </button>

              <button type="button" class="role-btn ${role === "technician" ? "active" : ""}" data-action="select-role" data-role="technician">
                <span class="role-icon">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
                </span>
                <span>Technician</span>
              </button>
            </div>

            ${role === "student" ? `
              <div class="seg-tabs">
                <button type="button" class="seg-btn ${state.studentAuthMode === "login" ? "active" : ""}" data-action="student-mode" data-mode="login">Student Sign In</button>
                <button type="button" class="seg-btn ${state.studentAuthMode === "register" ? "active" : ""}" data-action="student-mode" data-mode="register">Student Sign Up</button>
              </div>
            ` : ""}

            <form id="auth-form" autocomplete="off">
              ${isStudentRegister ? `
                <div class="field">
                  <label>Full Name</label>
                  <input class="input" name="name" required placeholder="Enter your full name" />
                </div>
                <div class="field">
                  <label>Department & Year</label>
                  <input class="input" name="department" placeholder="e.g. B.Tech CSE — Final Year" />
                </div>
              ` : ""}
              <div class="field">
                <label>Email Address</label>
                <input class="input" type="email" name="email" autocomplete="new-email" required placeholder="${titles.placeholderEmail}" />
              </div>
              <div class="field">
                <label>Password</label>
                <input class="input" type="password" name="password" autocomplete="new-password" required placeholder="••••••••" />
              </div>
              <button class="btn btn-primary btn-lg btn-block" type="submit">${titles.btn}</button>
            </form>

            ${role === "admin" ? `
              <div class="starter-note">
                <div>
                  <strong style="color:var(--ink)">Default Admin Login:</strong><br/>
                  <span style="font-family:monospace">admin@campus.edu</span> / <span style="font-family:monospace">admin123</span>
                </div>
                <button type="button" class="btn btn-sm" data-action="fill-admin">Fill</button>
              </div>
            ` : role === "technician" ? `
              <div class="starter-note">
                <div>
                  <strong style="color:var(--ink)">Technician Credentials:</strong><br/>
                  Use the email and password created by the Admin in <strong>Campus Setup</strong>.
                </div>
              </div>
            ` : `
              <div class="starter-note">
                <div>
                  <strong style="color:var(--ink)">New Student?</strong><br/>
                  Click <strong>Student Sign Up</strong> above to create your account in seconds.
                </div>
              </div>
            `}
          </div>
        </section>
      </div>
    `;
  }

  // --- STUDENT DASHBOARD ---
  function renderStudent() {
    syncDraftSelections();
    const d = state.draft;
    const bRooms = state.rooms.filter((r) => r.building_id === d.building_id);
    const hasRooms = state.buildings.length > 0 && bRooms.length > 0;

    const existing = hasRooms
      ? state.tickets.filter((t) => t.status !== "Resolved" && t.room_code === d.room_code && t.category === d.category)
      : [];

    const mineAll = state.tickets.filter((t) => t.reporter_id === state.user.id);
    const myPending = mineAll.filter((t) => t.status === "Pending").length;
    const myProgress = mineAll.filter((t) => t.status === "In Progress").length;
    const myResolved = mineAll.filter((t) => t.status === "Resolved").length;

    const mineFiltered = mineAll.filter((t) => {
      if (state.studentFilter === "OPEN") return t.status !== "Resolved";
      if (state.studentFilter === "RESOLVED") return t.status === "Resolved";
      return true;
    });

    return `
      ${renderTopbar()}
      <main class="container">
        <div class="hero-banner">
          <div>
            <h1>Welcome, ${esc(state.user.name.split(" ")[0])}</h1>
            <p>${esc(state.user.department || "Student Reporter")} · Report facility issues and watch live repair updates.</p>
          </div>
          <div class="hero-chips">
            <div class="hero-chip"><strong style="color:var(--amber)">${myPending}</strong><span>Pending</span></div>
            <div class="hero-chip"><strong style="color:var(--accent)">${myProgress}</strong><span>In Progress</span></div>
            <div class="hero-chip"><strong style="color:var(--green)">${myResolved}</strong><span>Resolved</span></div>
          </div>
        </div>

        <div class="student-grid">
          <div class="card">
            <div class="card-head">
              <h2>Report a Campus Issue</h2>
              <span style="font-size:12px;color:var(--ink-3)">Live Sync</span>
            </div>
            <div class="card-body">
              ${!state.buildings.length || !state.rooms.length ? `
                <div style="padding:20px;border-radius:11px;background:var(--amber-soft);border:1px solid rgba(217,119,6,0.3);color:var(--amber);font-size:13px">
                  <strong>Campus Setup Pending:</strong><br/>
                  No buildings or rooms have been added yet. Please ask the Campus Administrator to add buildings and rooms in <strong>Campus Setup</strong>.
                </div>
              ` : `
                <form id="report-form">
                  <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
                    <div class="field">
                      <label>1. Building / Block</label>
                      <select class="input" data-draft="building_id">
                        ${state.buildings.map((b) => `<option value="${esc(b.id)}" ${d.building_id === b.id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}
                      </select>
                    </div>
                    <div class="field">
                      <label>Room / Lab / Hall</label>
                      <select class="input" data-draft="room_code">
                        ${bRooms.length
                          ? bRooms.map((r) => `<option value="${esc(r.code)}" ${d.room_code === r.code ? "selected" : ""}>${esc(r.code)} — ${esc(r.name)}</option>`).join("")
                          : `<option value="">No rooms in this block</option>`}
                      </select>
                    </div>
                  </div>

                  <div class="field">
                    <label>2. Select Issue Category</label>
                    <div class="cat-picker">
                      ${CATEGORIES.map((c) => `
                        <button type="button" class="cat-btn ${d.category === c.id ? "selected" : ""}" data-action="pick-cat" data-cat="${esc(c.id)}">
                          <span style="color:${c.color}">${c.icon}</span>
                          <span>${esc(c.id)}</span>
                        </button>
                      `).join("")}
                    </div>
                  </div>

                  ${existing.length ? `
                    <div class="dup-card">
                      <div style="font-size:12px;font-weight:700;color:var(--amber);margin-bottom:6px">
                        Already reported in ${esc(d.room_code)} (${esc(d.category)}):
                      </div>
                      ${existing.map((ex) => `
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;background:var(--surface);padding:9px 11px;border-radius:9px;border:1px solid var(--border);margin-top:6px">
                          <div>
                            <div style="font-weight:700;font-size:13px">${esc(ex.title)}</div>
                            <div style="font-size:11px;color:var(--ink-3)">${esc(ex.code)} · ${esc(ex.status)} · ${ex.upvotes} confirmed</div>
                          </div>
                          <button type="button" class="btn btn-amber btn-sm" data-action="metoo" data-id="${ex.id}">👍 Me Too (+1)</button>
                        </div>
                      `).join("")}
                    </div>
                  ` : ""}

                  <div class="field">
                    <label>3. Issue Title</label>
                    <input class="input" data-draft="title" required placeholder="e.g. Ceiling fan not working in row 2" value="${esc(d.title)}" />
                  </div>

                  <div class="field">
                    <label>Urgency Level</label>
                    <div class="prio-group">
                      ${["Low", "Medium", "High"].map((p) => `
                        <button type="button" class="prio-btn ${d.priority === p ? "selected " + p.toLowerCase() : ""}" data-action="pick-prio" data-prio="${p}">${p}</button>
                      `).join("")}
                    </div>
                  </div>

                  <div class="field">
                    <label>Additional Notes (Optional)</label>
                    <textarea class="input" data-draft="description" placeholder="Describe the problem briefly so the technician is prepared...">${esc(d.description)}</textarea>
                  </div>

                  <div class="field">
                    <label>Photo Evidence (Optional)</label>
                    <div class="dropzone">
                      <span style="font-size:12px;color:var(--ink-2)">Attach a photo of the problem</span>
                      <div style="display:flex;gap:8px">
                        <button type="button" class="btn btn-sm" data-action="open-cam" data-target="student">📷 Live Camera</button>
                        <label class="btn btn-sm" style="cursor:pointer">
                          🖼️ Upload Image
                          <input type="file" accept="image/*" style="display:none" data-action="file-photo" data-target="student" />
                        </label>
                      </div>
                    </div>
                    <div id="cam-slot-student"></div>
                    ${d.photo_before ? `<img class="photo-lg" src="${esc(d.photo_before)}" alt="Issue preview" />` : ""}
                  </div>

                  <button class="btn btn-primary btn-lg btn-block" type="submit" ${!hasRooms ? "disabled" : ""}>Submit Complaint →</button>
                </form>
              `}
            </div>
          </div>

          <div class="card">
            <div class="card-head" style="flex-wrap:wrap">
              <h2>My Reported Issues (${mineFiltered.length})</h2>
              <div class="filter-pills">
                <button type="button" class="pill-tab ${state.studentFilter === "ALL" ? "active" : ""}" data-action="stu-filter" data-val="ALL">All</button>
                <button type="button" class="pill-tab ${state.studentFilter === "OPEN" ? "active" : ""}" data-action="stu-filter" data-val="OPEN">Open</button>
                <button type="button" class="pill-tab ${state.studentFilter === "RESOLVED" ? "active" : ""}" data-action="stu-filter" data-val="RESOLVED">Resolved</button>
              </div>
            </div>
            <div class="card-body" style="display:flex;flex-direction:column;gap:12px">
              ${mineFiltered.length ? mineFiltered.map((t) => {
                const cm = catMeta(t.category);
                return `
                  <div class="issue-card">
                    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">
                      <div style="display:flex;align-items:center;gap:10px">
                        <div style="width:36px;height:36px;border-radius:10px;background:var(--surface);border:1px solid var(--border);display:grid;place-items:center;color:${cm.color};flex-shrink:0">
                          ${cm.icon}
                        </div>
                        <div>
                          <div style="font-size:12px;font-weight:700;color:var(--accent)">${esc(t.code)} · ${esc(t.room_code)} <span style="color:var(--ink-3);font-weight:500">(${esc(t.building_name)})</span></div>
                          <div style="font-weight:700;font-size:14px">${esc(t.title)}</div>
                        </div>
                      </div>
                      <div style="display:flex;gap:6px;flex-shrink:0">${priorityBadge(t.priority)} ${statusBadge(t.status)}</div>
                    </div>

                    <div style="display:flex;align-items:center;justify-content:space-between;margin-top:10px;font-size:12px;color:var(--ink-2);flex-wrap:wrap;gap:8px">
                      <span>${esc(t.category)} · Technician: <strong>${esc(t.assignee_name || "Awaiting assignment")}</strong></span>
                      <span>${timeAgo(t.created_at)}</span>
                    </div>

                    ${t.photo_before ? `<img class="photo-lg" src="${esc(t.photo_before)}" alt="Reported issue" />` : ""}

                    <div class="timeline">
                      <div class="tl-step ${t.status === "Pending" ? "current" : "done"}">1. Reported</div>
                      <div class="tl-step ${t.status === "In Progress" ? "current" : t.status === "Resolved" ? "done" : ""}">2. In Progress</div>
                      <div class="tl-step ${t.status === "Resolved" ? "done" : ""}">3. Resolved</div>
                    </div>

                    ${t.status === "Resolved" ? `
                      <div style="margin-top:10px;padding:10px 12px;border-radius:9px;background:var(--green-soft);color:var(--green);font-size:12px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
                        <div><strong>Technician Resolution:</strong> ${esc(t.resolution_notes)}</div>
                        <div>
                          ${t.rating ? `
                            <span class="rating-chip">★ ${t.rating}/5 Rated</span>
                          ` : `
                            <div style="display:flex;align-items:center;gap:4px">
                              <span style="font-size:11px;font-weight:700;color:var(--ink-2)">Rate repair:</span>
                              <div class="star-bar">
                                ${[1, 2, 3, 4, 5].map((n) => `
                                  <button type="button" class="star-btn" data-action="rate-ticket" data-id="${t.id}" data-stars="${n}" title="Rate ${n} star${n > 1 ? "s" : ""}">★</button>
                                `).join("")}
                              </div>
                            </div>
                          `}
                        </div>
                      </div>
                    ` : ""}
                  </div>
                `;
              }).join("") : `<div style="text-align:center;padding:34px 16px;color:var(--ink-3)">No issues reported yet.</div>`}
            </div>
          </div>
        </div>
      </main>
    `;
  }

  // --- ADMIN DASHBOARD ---
  function renderAdmin() {
    const total = state.tickets.length;
    const pending = state.tickets.filter((t) => t.status === "Pending").length;
    const inProg = state.tickets.filter((t) => t.status === "In Progress").length;
    const resolved = state.tickets.filter((t) => t.status === "Resolved").length;
    const unassignedCount = state.tickets.filter((t) => !t.assigned_to && t.status !== "Resolved").length;
    const resRate = total ? Math.round((resolved / total) * 100) : 100;
    const needsSetup = state.buildings.length === 0 || state.rooms.length === 0 || state.technicians.length === 0;

    return `
      ${renderTopbar()}
      <main class="container">
        <div class="hero-banner">
          <div>
            <h1>Campus Operations Console</h1>
            <p>Manage your campus buildings, rooms, technicians, and live maintenance requests.</p>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <div class="filter-pills">
              <button type="button" class="pill-tab ${state.adminTab === "queue" ? "active" : ""}" data-action="admin-tab" data-tab="queue">
                Complaints Queue (${total})
              </button>
              <button type="button" class="pill-tab ${state.adminTab === "setup" ? "active" : ""}" data-action="admin-tab" data-tab="setup">
                ⚙️ Campus Setup (${state.buildings.length} Blocks · ${state.rooms.length} Rooms · ${state.technicians.length} Techs)
              </button>
            </div>
          </div>
        </div>

        ${state.adminTab === "setup" ? renderAdminSetup() : renderAdminQueue({ total, pending, inProg, resolved, unassignedCount, resRate, needsSetup })}
      </main>
    `;
  }

  function renderAdminSetup() {
    syncDraftSelections();
    const hasBuildings = state.buildings.length > 0;
    return `
      ${state.setupNotice ? `
        <div class="alert-box ${state.setupNotice.type === "error" ? "alert-error" : "alert-success"}">
          <span>${esc(state.setupNotice.text)}</span>
          <button type="button" class="btn btn-sm btn-ghost" data-action="clear-notice">✕</button>
        </div>
      ` : ""}

      <div class="setup-grid">
        <div class="card">
          <div class="card-head">
            <h2>1. Buildings / Blocks (${state.buildings.length})</h2>
            <span class="badge badge-progress">Step 1</span>
          </div>
          <div class="card-body">
            <form id="add-building-form">
              <div class="field">
                <label>Short Block ID</label>
                <input id="inp-bldg-id" class="input" name="id" required placeholder="e.g. A-BLOCK, CSE, MAIN" />
              </div>
              <div class="field">
                <label>Building Full Name</label>
                <input id="inp-bldg-name" class="input" name="name" required placeholder="e.g. Admin Block" />
              </div>
              <button type="button" class="btn btn-primary btn-block" data-action="submit-building">+ Add Building</button>
            </form>

            <div style="margin-top:14px">
              ${state.buildings.length ? state.buildings.map((b) => `
                <div class="setup-item">
                  <div>
                    <strong style="color:var(--accent)">${esc(b.id)}</strong> — ${esc(b.name)}
                  </div>
                  <button type="button" class="btn btn-sm btn-danger" data-action="del-building" data-id="${esc(b.id)}">Remove</button>
                </div>
              `).join("") : `<div style="font-size:12px;color:var(--ink-3);text-align:center;padding:12px">No buildings added yet.</div>`}
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h2>2. Rooms / Labs / Halls (${state.rooms.length})</h2>
            <span class="badge ${hasBuildings ? "badge-progress" : "badge-pending"}">Step 2</span>
          </div>
          <div class="card-body">
            ${!hasBuildings ? `
              <div class="lock-hint">Add at least 1 Building in Step 1 first to unlock adding rooms.</div>
            ` : ""}
            <form id="add-room-form">
              <div class="field">
                <label>Select Building</label>
                <select id="inp-room-bldg" class="input" name="building_id" data-action="setup-building-select" required ${!hasBuildings ? "disabled" : ""}>
                  ${hasBuildings
                    ? state.buildings.map((b) => `<option value="${esc(b.id)}" ${state.setupBuildingId === b.id ? "selected" : ""}>${esc(b.id)} — ${esc(b.name)}</option>`).join("")
                    : `<option value="">Add a building first</option>`}
                </select>
              </div>
              <div style="display:grid;grid-template-columns:1.3fr 0.7fr;gap:8px">
                <div class="field">
                  <label>Room Code</label>
                  <input id="inp-room-code" class="input" name="code" required placeholder="e.g. A-101, LAB-1" ${!hasBuildings ? "disabled" : ""} />
                </div>
                <div class="field">
                  <label>Floor</label>
                  <input id="inp-room-floor" class="input" type="number" name="floor" value="1" min="0" max="20" ${!hasBuildings ? "disabled" : ""} />
                </div>
              </div>
              <div class="field">
                <label>Room / Lab Name</label>
                <input id="inp-room-name" class="input" name="name" required placeholder="e.g. Smart Classroom 101" ${!hasBuildings ? "disabled" : ""} />
              </div>
              <button type="button" class="btn btn-primary btn-block" data-action="submit-room" ${!hasBuildings ? "disabled" : ""}>+ Add Room</button>
            </form>

            <div style="margin-top:14px;max-height:320px;overflow-y:auto">
              ${state.rooms.length ? state.rooms.map((r) => `
                <div class="setup-item">
                  <div>
                    <strong>${esc(r.code)}</strong> · ${esc(r.name)}
                    <div style="font-size:11px;color:var(--ink-3)">${esc(r.building_id)} · Floor ${r.floor}</div>
                  </div>
                  <button type="button" class="btn btn-sm btn-danger" data-action="del-room" data-code="${esc(r.code)}">Remove</button>
                </div>
              `).join("") : `<div style="font-size:12px;color:var(--ink-3);text-align:center;padding:12px">No rooms added yet.</div>`}
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h2>3. Maintenance Technicians (${state.technicians.length})</h2>
            <span class="badge badge-progress">Step 3</span>
          </div>
          <div class="card-body">
            <form id="add-tech-form">
              <div class="field">
                <label>Technician Full Name</label>
                <input id="inp-tech-name" class="input" name="name" required placeholder="e.g. Suresh Kumar" />
              </div>
              <div class="field">
                <label>Login Email</label>
                <input id="inp-tech-email" class="input" type="email" name="email" required placeholder="suresh@campus.edu" />
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
                <div class="field">
                  <label>Password</label>
                  <input id="inp-tech-pw" class="input" name="password" required placeholder="tech123" />
                </div>
                <div class="field">
                  <label>Specialty</label>
                  <select id="inp-tech-spec" class="input" name="specialty">
                    <option value="Electrical & HVAC / AC">Electrical & HVAC / AC</option>
                    <option value="IT & Projector Systems">IT & Projector Systems</option>
                    <option value="Plumbing & Furniture">Plumbing & Furniture</option>
                    <option value="General Maintenance">General Maintenance</option>
                  </select>
                </div>
              </div>
              <button type="button" class="btn btn-primary btn-block" data-action="submit-tech">+ Add Technician</button>
            </form>

            <div style="margin-top:14px">
              ${state.technicians.length ? state.technicians.map((tech) => `
                <div class="setup-item">
                  <div>
                    <strong>${esc(tech.name)}</strong>
                    <div style="font-size:11px;color:var(--ink-3)">${esc(tech.specialty)} · ${esc(tech.email)}</div>
                  </div>
                  <button type="button" class="btn btn-sm btn-danger" data-action="del-tech" data-id="${tech.id}">Remove</button>
                </div>
              `).join("") : `<div style="font-size:12px;color:var(--ink-3);text-align:center;padding:12px">No technicians added yet.</div>`}
            </div>
          </div>
        </div>
      </div>

      ${state.buildings.length > 0 && state.rooms.length > 0 && state.technicians.length > 0 ? `
        <div class="setup-banner" style="margin-top:18px;background:var(--green-soft);border-color:rgba(5,150,105,0.3)">
          <div>
            <strong style="color:var(--green)">✓ Campus Setup Complete!</strong>
            <div style="font-size:12px;color:var(--ink-2)">Your blocks, rooms, and technicians are saved. Switch to the Complaints Queue to begin live operations.</div>
          </div>
          <button type="button" class="btn btn-green btn-sm" data-action="admin-tab" data-tab="queue">Go to Complaints Queue →</button>
        </div>
      ` : ""}
    `;
  }

  function renderAdminQueue({ total, pending, inProg, resolved, unassignedCount, resRate, needsSetup }) {
    const q = state.adminFilters.q.trim().toLowerCase();
    const filtered = state.tickets.filter((t) => {
      if (state.adminFilters.status !== "ALL" && t.status !== state.adminFilters.status) return false;
      if (state.adminFilters.building !== "ALL" && t.building_id !== state.adminFilters.building) return false;
      if (state.adminFilters.techId !== "ALL" && String(t.assigned_to || "") !== state.adminFilters.techId) return false;
      if (q && !`${t.code} ${t.title} ${t.room_code} ${t.category} ${t.reporter_name} ${t.assignee_name}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const catBreakdown = CATEGORIES.map((c) => ({
      ...c,
      count: state.tickets.filter((t) => t.category === c.id).length
    })).filter((c) => c.count > 0);
    const denom = Math.max(1, total);

    return `
      ${needsSetup ? `
        <div class="setup-banner">
          <div>
            <strong>Get Started: Add Your College Details</strong>
            <div style="font-size:12px;color:var(--ink-2)">Add your college Buildings, Rooms, and Technicians so students can start submitting reports.</div>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-action="admin-tab" data-tab="setup">Open Campus Setup →</button>
        </div>
      ` : ""}

      <div class="kpi-grid">
        <div class="kpi-card">
          <div>
            <div class="kpi-label">Total Complaints</div>
            <div class="kpi-value">${total}</div>
            <div class="kpi-sub">${resRate}% resolution rate</div>
          </div>
          <div class="kpi-icon" style="background:var(--accent-soft);color:var(--accent)">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/></svg>
          </div>
        </div>

        <div class="kpi-card">
          <div>
            <div class="kpi-label">Pending Dispatch</div>
            <div class="kpi-value" style="color:var(--amber)">${pending}</div>
            <div class="kpi-sub">${unassignedCount} unassigned</div>
          </div>
          <div class="kpi-icon" style="background:var(--amber-soft);color:var(--amber)">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
          </div>
        </div>

        <div class="kpi-card">
          <div>
            <div class="kpi-label">In Progress</div>
            <div class="kpi-value" style="color:var(--accent)">${inProg}</div>
            <div class="kpi-sub">Technicians currently working</div>
          </div>
          <div class="kpi-icon" style="background:var(--accent-soft);color:var(--accent)">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
          </div>
        </div>

        <div class="kpi-card">
          <div>
            <div class="kpi-label">Resolved</div>
            <div class="kpi-value" style="color:var(--green)">${resolved}</div>
            <div class="kpi-sub">Completed & verified</div>
          </div>
          <div class="kpi-icon" style="background:var(--green-soft);color:var(--green)">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="M22 4L12 14.01l-3-3"/></svg>
          </div>
        </div>
      </div>

      ${state.technicians.length ? `
        <div class="tech-strip">
          ${state.technicians.map((tech) => {
            const activeJobs = state.tickets.filter((t) => t.assigned_to === tech.id && t.status !== "Resolved").length;
            const avgRating = getTechAvgRating(tech.id);
            const isSel = state.adminFilters.techId === String(tech.id);
            return `
              <div class="tech-pill-card ${isSel ? "active" : ""}" data-action="filter-tech" data-id="${tech.id}" title="Click to filter by ${esc(tech.name)}">
                <div style="display:flex;align-items:center;gap:10px">
                  <div class="avatar" style="width:34px;height:34px;font-size:12px">${esc(initials(tech.name))}</div>
                  <div>
                    <div style="font-weight:700;font-size:13px">${esc(tech.name)}</div>
                    <div style="font-size:11px;color:var(--ink-3)">${esc(tech.specialty)}</div>
                  </div>
                </div>
                <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">
                  <span class="badge ${activeJobs ? "badge-progress" : "badge-resolved"}">${activeJobs} active</span>
                  ${avgRating ? `<span class="rating-chip">★ ${avgRating}</span>` : `<span style="font-size:11px;color:var(--ink-3)">No ratings yet</span>`}
                </div>
              </div>
            `;
          }).join("")}
        </div>
      ` : ""}

      ${catBreakdown.length ? `
        <div class="cat-bar-card">
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px">
            <strong>Issues by Category</strong>
            <span style="color:var(--ink-3)">${total} total reports</span>
          </div>
          <div class="stacked-bar">
            ${catBreakdown.map((c) => `<div style="width:${(c.count / denom) * 100}%;background:${c.color}" title="${esc(c.id)}: ${c.count}"></div>`).join("")}
          </div>
          <div class="cat-legend">
            ${catBreakdown.map((c) => `
              <span class="cat-legend-item">
                <span class="legend-dot" style="background:${c.color}"></span>
                ${esc(c.id)} (<strong>${c.count}</strong>)
              </span>
            `).join("")}
          </div>
        </div>
      ` : ""}

      <div class="card">
        <div class="card-head" style="flex-wrap:wrap;gap:12px">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <h2>Complaints Queue (${filtered.length})</h2>
            <div class="filter-pills">
              ${["ALL", "Pending", "In Progress", "Resolved"].map((st) => `
                <button type="button" class="pill-tab ${state.adminFilters.status === st ? "active" : ""}" data-action="admin-status" data-val="${st}">
                  ${st === "ALL" ? "All" : st}
                </button>
              `).join("")}
            </div>
            ${state.adminFilters.techId !== "ALL" ? `
              <button type="button" class="btn btn-sm" data-action="filter-tech" data-id="ALL">✕ Clear Technician Filter</button>
            ` : ""}
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <button type="button" class="btn btn-primary btn-sm" data-action="auto-assign" ${unassignedCount === 0 || !state.technicians.length ? "disabled" : ""}>
              ⚡ Auto-Assign${unassignedCount ? ` (${unassignedCount})` : ""}
            </button>
            <input class="input" style="width:195px;padding:6px 11px" placeholder="Search ID, room, title..." value="${esc(state.adminFilters.q)}" data-afilter="q" />
            <select class="input" style="width:auto;padding:6px 11px" data-afilter="building">
              <option value="ALL" ${state.adminFilters.building === "ALL" ? "selected" : ""}>All Buildings</option>
              ${state.buildings.map((b) => `<option value="${esc(b.id)}" ${state.adminFilters.building === b.id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}
            </select>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Ticket & Room</th>
                <th>Issue Summary</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Assigned Technician</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.length ? filtered.map((t) => {
                const cm = catMeta(t.category);
                return `
                  <tr>
                    <td>
                      <div style="font-weight:800;color:var(--accent);font-size:13px">${esc(t.code)}</div>
                      <div style="font-weight:700;font-size:12px">${esc(t.room_code)} · <span style="font-weight:500;color:var(--ink-2)">${esc(t.building_name)}</span></div>
                      <div style="font-size:11px;color:var(--ink-3)">${timeAgo(t.created_at)}</div>
                    </td>
                    <td>
                      <div style="display:flex;align-items:center;gap:11px">
                        ${t.photo_before ? `<img class="thumb" src="${esc(t.photo_before)}" alt="Photo" />` : `
                          <div style="width:42px;height:42px;border-radius:9px;background:var(--surface-2);border:1px solid var(--border);display:grid;place-items:center;color:${cm.color};flex-shrink:0">
                            ${cm.icon}
                          </div>
                        `}
                        <div>
                          <div style="font-weight:700;font-size:13px">${esc(t.title)}</div>
                          <div style="font-size:12px;color:var(--ink-3)">
                            ${esc(t.category)} · By ${esc(t.reporter_name)}
                            ${t.upvotes > 1 ? `<span class="badge badge-pending" style="margin-left:4px">+${t.upvotes - 1} Me Too</span>` : ""}
                            ${t.rating ? `<span class="rating-chip" style="margin-left:4px">★ ${t.rating}/5</span>` : ""}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>${priorityBadge(t.priority)}</td>
                    <td>${statusBadge(t.status)}</td>
                    <td>
                      ${t.status !== "Resolved" ? `
                        <select class="input" style="width:175px;padding:6px 9px;font-size:12px;font-weight:600" data-action="assign-tech" data-id="${t.id}">
                          <option value="">Unassigned</option>
                          ${state.technicians.map((tech) => `<option value="${tech.id}" ${t.assigned_to === tech.id ? "selected" : ""}>${esc(tech.name)}</option>`).join("")}
                        </select>
                      ` : `<span style="font-weight:600">${esc(t.assignee_name || "—")}</span>`}
                    </td>
                    <td>
                      <div style="display:flex;gap:6px">
                        <button type="button" class="btn btn-sm" data-action="open-drawer" data-id="${t.id}">Details</button>
                        <button type="button" class="btn btn-sm btn-danger" data-action="delete-ticket" data-id="${t.id}">Delete</button>
                      </div>
                    </td>
                  </tr>
                `;
              }).join("") : `<tr><td colspan="6" style="text-align:center;padding:34px;color:var(--ink-3)">No complaints in the queue yet.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // --- TECHNICIAN DASHBOARD ---
  function renderTechnician() {
    const list = state.tickets;
    const pending = list.filter((t) => t.status === "Pending").length;
    const active = list.filter((t) => t.status === "In Progress").length;
    const done = list.filter((t) => t.status === "Resolved").length;

    return `
      ${renderTopbar()}
      <main class="container">
        <div class="hero-banner">
          <div>
            <h1>Technician Work Queue</h1>
            <p>Specialty: <strong>${esc(state.user.specialty)}</strong> · Tasks assigned to you update live.</p>
          </div>
          <div class="hero-chips">
            <div class="hero-chip"><strong style="color:var(--amber)">${pending}</strong><span>Pending</span></div>
            <div class="hero-chip"><strong style="color:var(--accent)">${active}</strong><span>In Progress</span></div>
            <div class="hero-chip"><strong style="color:var(--green)">${done}</strong><span>Resolved</span></div>
          </div>
        </div>

        <div class="tech-grid">
          ${list.length ? list.map((t) => `
            <div class="card">
              <div class="card-head">
                <strong>${esc(t.code)} · ${esc(t.room_code)}</strong>
                <div style="display:flex;gap:6px">${priorityBadge(t.priority)} ${statusBadge(t.status)}</div>
              </div>
              <div class="card-body">
                <div style="font-size:12px;color:var(--ink-3)">${esc(t.building_name)} · ${esc(t.category)} · ${timeAgo(t.created_at)}</div>
                <h3 style="margin:5px 0 6px;font-size:16px">${esc(t.title)}</h3>
                <p style="margin:0 0 12px;color:var(--ink-2);font-size:13px">${esc(t.description)}</p>

                ${t.photo_before ? `<img class="photo-lg" src="${esc(t.photo_before)}" alt="Reported issue" style="margin-bottom:12px" />` : ""}

                ${t.status === "Pending" ? `
                  <button type="button" class="btn btn-primary btn-block" data-action="tech-start" data-id="${t.id}">▶ Start Repair Work</button>
                ` : ""}

                ${t.status === "In Progress" ? `
                  <form class="resolve-form" data-id="${t.id}" style="padding-top:12px;border-top:1px solid var(--border)">
                    <div class="field">
                      <label>Resolution Notes</label>
                      <input class="input" name="resolution_notes" required placeholder="Describe what was repaired or replaced..." />
                    </div>
                    <div class="field">
                      <label>After-Repair Photo (Optional)</label>
                      <label class="btn btn-sm" style="cursor:pointer">
                        📷 Upload After Photo
                        <input type="file" accept="image/*" style="display:none" data-action="tech-photo" data-id="${t.id}" />
                      </label>
                      ${state.techPhotos[t.id] ? `<img class="photo-lg" src="${esc(state.techPhotos[t.id])}" />` : ""}
                    </div>
                    <button class="btn btn-green btn-block" type="submit">✓ Mark as Resolved</button>
                  </form>
                ` : ""}

                ${t.status === "Resolved" ? `
                  <div style="padding:10px 12px;border-radius:9px;background:var(--green-soft);color:var(--green);font-size:12px;display:flex;justify-content:space-between;align-items:center;gap:8px">
                    <div><strong>Resolved:</strong> ${esc(t.resolution_notes)}</div>
                    ${t.rating ? `<span class="rating-chip">★ ${t.rating}/5</span>` : ""}
                  </div>
                ` : ""}
              </div>
            </div>
          `).join("") : `<div class="card"><div class="card-body" style="text-align:center;color:var(--ink-3);padding:34px">No maintenance tasks assigned to you right now.</div></div>`}
        </div>
      </main>
    `;
  }

  // --- Admin Slide-Over Detail Drawer + Printable Work-Order Slip ---
  function renderDrawer() {
    const root = document.getElementById("drawer-root");
    const printRoot = document.getElementById("print-slip-root");
    if (!root) return;

    const printTicket = state.printTicketId ? state.tickets.find((x) => x.id === state.printTicketId) : null;
    if (printRoot) {
      if (printTicket) {
        printRoot.innerHTML = `
          <div class="wo-header">
            <div>
              <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#475569">CampusCare Facility Maintenance</div>
              <h2 style="margin:2px 0 0;font-size:20px">Technician Work-Order Slip</h2>
            </div>
            <div style="text-align:right">
              <div style="font-size:18px;font-weight:800">${esc(printTicket.code)}</div>
              <div style="font-size:11px;color:#475569">Issued: ${new Date().toLocaleString()}</div>
            </div>
          </div>

          <div class="wo-grid">
            <div><strong>Room / Location:</strong> ${esc(printTicket.room_code)} (${esc(printTicket.room_name)})</div>
            <div><strong>Building / Block:</strong> ${esc(printTicket.building_name)} (Floor ${printTicket.floor})</div>
            <div><strong>Category:</strong> ${esc(printTicket.category)}</div>
            <div><strong>Priority / Status:</strong> ${esc(printTicket.priority)} · ${esc(printTicket.status)}</div>
            <div><strong>Assigned Technician:</strong> ${esc(printTicket.assignee_name || "Unassigned")}</div>
            <div><strong>Reported By:</strong> ${esc(printTicket.reporter_name)}</div>
          </div>

          <div class="wo-box">
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#475569;margin-bottom:4px">Issue Description</div>
            <div style="font-size:15px;font-weight:700;margin-bottom:6px">${esc(printTicket.title)}</div>
            <div style="font-size:13px;color:#1E293B">${esc(printTicket.description)}</div>
            ${printTicket.photo_before ? `<img class="wo-photo" src="${esc(printTicket.photo_before)}" alt="Reported Issue Photo" />` : ""}
          </div>

          <div class="wo-box" style="min-height:110px">
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#475569;margin-bottom:6px">Field Technician Completion Notes & Parts Used</div>
            ${printTicket.resolution_notes ? `<div style="font-size:13px">${esc(printTicket.resolution_notes)}</div>` : `<div style="height:64px"></div>`}
          </div>

          <div class="wo-sign-grid">
            <div class="wo-sign-line">Technician Signature & Date</div>
            <div class="wo-sign-line">Estate Supervisor Verification</div>
          </div>
        `;
      } else {
        printRoot.innerHTML = "";
      }
    }

    if (!state.drawerTicketId) {
      root.innerHTML = "";
      return;
    }
    const t = state.tickets.find((x) => x.id === state.drawerTicketId);
    if (!t) {
      root.innerHTML = "";
      return;
    }

    root.innerHTML = `
      <div class="drawer-bg" data-action="close-drawer">
        <div class="drawer-panel" onclick="event.stopPropagation()">
          <div class="card-head">
            <div>
              <strong style="color:var(--accent)">${esc(t.code)}</strong>
              <span style="margin-left:8px">${statusBadge(t.status)}</span>
            </div>
            <div style="display:flex;gap:6px">
              <button type="button" class="btn btn-sm" data-action="print-slip" data-id="${t.id}" title="Print or Save Work-Order Job Sheet">🖨️ Print Slip</button>
              <button type="button" class="btn btn-sm btn-ghost" data-action="close-drawer">✕ Close</button>
            </div>
          </div>
          <div class="card-body" style="flex:1">
            <h2 style="margin:0 0 6px;font-size:18px">${esc(t.title)}</h2>
            <p style="margin:0 0 16px;color:var(--ink-2)">${esc(t.description)}</p>

            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:14px;border-radius:11px;background:var(--surface-2);border:1px solid var(--border);margin-bottom:16px;font-size:13px">
              <div><div style="font-size:11px;color:var(--ink-3)">LOCATION</div><strong>${esc(t.room_code)} · ${esc(t.building_name)}</strong></div>
              <div><div style="font-size:11px;color:var(--ink-3)">CATEGORY</div><strong>${esc(t.category)}</strong></div>
              <div><div style="font-size:11px;color:var(--ink-3)">REPORTED BY</div><strong>${esc(t.reporter_name)}</strong></div>
              <div><div style="font-size:11px;color:var(--ink-3)">CONFIRMATIONS</div><strong>${t.upvotes} student(s)</strong></div>
            </div>

            ${t.status !== "Resolved" ? `
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:16px">
                <div class="field" style="margin:0">
                  <label>Assign Technician</label>
                  <select class="input" data-action="assign-tech" data-id="${t.id}">
                    <option value="">Unassigned</option>
                    ${state.technicians.map((tech) => `<option value="${tech.id}" ${t.assigned_to === tech.id ? "selected" : ""}>${esc(tech.name)}</option>`).join("")}
                  </select>
                </div>
                <div class="field" style="margin:0">
                  <label>Priority Level</label>
                  <select class="input" data-action="change-prio" data-id="${t.id}">
                    ${["Low", "Medium", "High"].map((p) => `<option value="${p}" ${t.priority === p ? "selected" : ""}>${p}</option>`).join("")}
                  </select>
                </div>
              </div>
            ` : ""}

            ${t.photo_before ? `
              <div style="margin-bottom:14px">
                <div style="font-size:12px;font-weight:700;color:var(--ink-2)">Reported Photo</div>
                <img class="photo-lg" src="${esc(t.photo_before)}" alt="Before repair" />
              </div>
            ` : ""}

            ${t.photo_after ? `
              <div style="margin-bottom:14px">
                <div style="font-size:12px;font-weight:700;color:var(--ink-2)">After-Repair Photo</div>
                <img class="photo-lg" src="${esc(t.photo_after)}" alt="After repair" />
              </div>
            ` : ""}

            ${t.resolution_notes ? `
              <div style="padding:12px 14px;border-radius:10px;background:var(--green-soft);color:var(--green);font-size:13px">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
                  <strong>Resolution Summary:</strong>
                  ${t.rating ? `<span class="rating-chip">★ ${t.rating}/5 Student Rating</span>` : ""}
                </div>
                <div>${esc(t.resolution_notes)}</div>
              </div>
            ` : ""}
          </div>
        </div>
      </div>
    `;
  }

  // --- Camera Capture ---
  async function openCamera(target) {
    stopCamera();
    const slot = document.getElementById(`cam-slot-${target}`);
    if (!slot || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast("Camera unavailable — please use Upload Image.", "err");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      state.stream = stream;
      slot.innerHTML = `
        <div class="cam-box">
          <video id="cam-video" autoplay playsinline muted></video>
          <div style="display:flex;gap:8px;padding:8px;background:#111">
            <button type="button" class="btn btn-primary btn-sm" style="flex:1" data-action="snap-cam">Capture Photo</button>
            <button type="button" class="btn btn-sm" data-action="close-cam">Cancel</button>
          </div>
        </div>
      `;
      document.getElementById("cam-video").srcObject = stream;
    } catch {
      toast("Camera permission denied. Use Upload Image instead.", "err");
    }
  }

  function snapCamera() {
    const video = document.getElementById("cam-video");
    if (!video) return;
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(800, video.videoWidth || 640);
    canvas.height = Math.round((canvas.width / (video.videoWidth || 640)) * (video.videoHeight || 480));
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    state.draft.photo_before = canvas.toDataURL("image/jpeg", 0.8);
    stopCamera();
    render();
  }

  function render() {
    const app = document.getElementById("app");
    if (!state.user) app.innerHTML = renderAuth();
    else if (state.user.role === "admin") app.innerHTML = renderAdmin();
    else if (state.user.role === "technician") app.innerHTML = renderTechnician();
    else app.innerHTML = renderStudent();
    renderDrawer();
  }

  // Click Events
  document.addEventListener("click", async (e) => {
    const el = e.target.closest("[data-action]");
    if (!el) return;
    const act = el.dataset.action;

    try {
      if (act === "toggle-theme") {
        applyTheme(state.theme === "dark" ? "light" : "dark");
        render();
      } else if (act === "select-role") {
        state.authRole = el.dataset.role;
        render();
      } else if (act === "student-mode") {
        state.studentAuthMode = el.dataset.mode;
        render();
      } else if (act === "fill-admin") {
        const emailInp = document.querySelector('#auth-form input[name="email"]');
        const pwInp = document.querySelector('#auth-form input[name="password"]');
        if (emailInp) emailInp.value = "admin@campus.edu";
        if (pwInp) pwInp.value = "admin123";
      } else if (act === "logout") {
        await api("/api/auth/logout", { method: "POST" });
        state.user = null;
        state.drawerTicketId = null;
        render();
      } else if (act === "admin-tab") {
        state.adminTab = el.dataset.tab;
        state.setupNotice = null;
        render();
      } else if (act === "clear-notice") {
        state.setupNotice = null;
        render();
      } else if (act === "submit-building") {
        await handleAddBuilding();
      } else if (act === "submit-room") {
        await handleAddRoom();
      } else if (act === "submit-tech") {
        await handleAddTechnician();
      } else if (act === "del-building") {
        const res = await api(`/api/setup/buildings/${encodeURIComponent(el.dataset.id)}`, { method: "DELETE" });
        state.buildings = res.buildings;
        state.rooms = res.rooms;
        syncDraftSelections();
        state.setupNotice = { type: "success", text: `Removed building ${el.dataset.id}.` };
        render();
      } else if (act === "del-room") {
        const res = await api(`/api/setup/rooms/${encodeURIComponent(el.dataset.code)}`, { method: "DELETE" });
        state.rooms = res.rooms;
        syncDraftSelections();
        state.setupNotice = { type: "success", text: `Removed room ${el.dataset.code}.` };
        render();
      } else if (act === "del-tech") {
        const res = await api(`/api/setup/technicians/${encodeURIComponent(el.dataset.id)}`, { method: "DELETE" });
        state.technicians = res.technicians;
        state.setupNotice = { type: "success", text: "Removed technician account." };
        render();
      } else if (act === "pick-cat") {
        state.draft.category = el.dataset.cat;
        render();
      } else if (act === "pick-prio") {
        state.draft.priority = el.dataset.prio;
        render();
      } else if (act === "stu-filter") {
        state.studentFilter = el.dataset.val;
        render();
      } else if (act === "admin-status") {
        state.adminFilters.status = el.dataset.val;
        render();
      } else if (act === "filter-tech") {
        const next = el.dataset.id;
        state.adminFilters.techId = state.adminFilters.techId === next ? "ALL" : next;
        render();
      } else if (act === "auto-assign") {
        const res = await api("/api/tickets/auto-assign", { method: "POST" });
        if (res.assigned_count > 0) {
          toast(`Auto-assigned ${res.assigned_count} issue${res.assigned_count > 1 ? "s" : ""} by specialty & workload`, "ok");
        } else {
          toast("No unassigned open issues to assign");
        }
      } else if (act === "rate-ticket") {
        const stars = Number(el.dataset.stars);
        await api(`/api/tickets/${el.dataset.id}`, {
          method: "PATCH",
          body: { action: "rate", rating: stars }
        });
        toast(`Rated repair ${stars}/5 stars!`, "ok");
      } else if (act === "print-slip") {
        state.printTicketId = Number(el.dataset.id);
        renderDrawer();
        setTimeout(() => window.print(), 60);
      } else if (act === "open-drawer") {
        state.drawerTicketId = Number(el.dataset.id);
        renderDrawer();
      } else if (act === "close-drawer") {
        state.drawerTicketId = null;
        renderDrawer();
      } else if (act === "open-cam") {
        await openCamera(el.dataset.target);
      } else if (act === "snap-cam") {
        snapCamera();
      } else if (act === "close-cam") {
        stopCamera();
        render();
      } else if (act === "metoo") {
        await api(`/api/tickets/${el.dataset.id}/metoo`, { method: "POST" });
        toast("Confirmed! Issue priority boosted.", "ok");
      } else if (act === "tech-start") {
        await api(`/api/tickets/${el.dataset.id}`, { method: "PATCH", body: { action: "start" } });
        toast("Status updated to In Progress", "ok");
      } else if (act === "delete-ticket") {
        await api(`/api/tickets/${el.dataset.id}`, { method: "DELETE" });
        toast("Complaint removed");
      }
    } catch (err) {
      if (state.adminTab === "setup") {
        state.setupNotice = { type: "error", text: err.message };
        render();
      }
      toast(err.message, "err");
    }
  });

  document.addEventListener("change", async (e) => {
    const el = e.target;
    try {
      if (el.dataset.action === "setup-building-select") {
        state.setupBuildingId = el.value;
      } else if (el.dataset.action === "assign-tech") {
        await api(`/api/tickets/${el.dataset.id}`, {
          method: "PATCH",
          body: { action: "assign", assigned_to: el.value ? Number(el.value) : null }
        });
        toast("Technician updated", "ok");
      } else if (el.dataset.action === "change-prio") {
        await api(`/api/tickets/${el.dataset.id}`, {
          method: "PATCH",
          body: { priority: el.value }
        });
        toast("Priority updated", "ok");
      } else if (el.dataset.action === "file-photo") {
        const file = el.files && el.files[0];
        if (!file) return;
        const r = new FileReader();
        r.onload = () => { state.draft.photo_before = r.result; render(); };
        r.readAsDataURL(file);
      } else if (el.dataset.action === "tech-photo") {
        const file = el.files && el.files[0];
        if (!file) return;
        const r = new FileReader();
        r.onload = () => { state.techPhotos[el.dataset.id] = r.result; render(); };
        r.readAsDataURL(file);
      } else if (el.dataset.afilter) {
        state.adminFilters[el.dataset.afilter] = el.value;
        render();
      } else if (el.dataset.draft) {
        state.draft[el.dataset.draft] = el.value;
        render();
      }
    } catch (err) {
      toast(err.message, "err");
    }
  });

  document.addEventListener("input", (e) => {
    const el = e.target;
    if (el.dataset.afilter === "q") {
      state.adminFilters.q = el.value;
      render();
      const inp = document.querySelector('[data-afilter="q"]');
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    } else if (el.dataset.draft === "title" || el.dataset.draft === "description") {
      state.draft[el.dataset.draft] = el.value;
    }
  });

  document.addEventListener("submit", async (e) => {
    const form = e.target;
    e.preventDefault();
    const body = Object.fromEntries(new FormData(form).entries());

    try {
      if (form.id === "auth-form") {
        const isRegister = state.authRole === "student" && state.studentAuthMode === "register";
        const url = isRegister ? "/api/auth/register" : "/api/auth/login";
        const payload = isRegister ? body : { ...body, role: state.authRole };
        await api(url, { method: "POST", body: payload });
        await loadData();
        render();
        toast(`Welcome, ${state.user.name}!`, "ok");
      } else if (form.id === "add-building-form") {
        await handleAddBuilding();
      } else if (form.id === "add-room-form") {
        await handleAddRoom();
      } else if (form.id === "add-tech-form") {
        await handleAddTechnician();
      } else if (form.id === "report-form") {
        await api("/api/tickets", { method: "POST", body: state.draft });
        state.draft.title = "";
        state.draft.description = "";
        state.draft.photo_before = "";
        stopCamera();
        toast("Complaint submitted!", "ok");
        render();
      } else if (form.classList.contains("resolve-form")) {
        const id = form.dataset.id;
        await api(`/api/tickets/${id}`, {
          method: "PATCH",
          body: { action: "resolve", resolution_notes: body.resolution_notes, photo_after: state.techPhotos[id] || "" }
        });
        delete state.techPhotos[id];
        toast("Issue marked as Resolved!", "ok");
      }
    } catch (err) {
      if (state.adminTab === "setup") {
        state.setupNotice = { type: "error", text: err.message };
        render();
      }
      toast(err.message, "err");
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.drawerTicketId) {
      state.drawerTicketId = null;
      renderDrawer();
    }
  });

  (async function init() {
    applyTheme(state.theme);
    connectLive();
    try { await loadData(); } catch {}
    render();
  })();
})();
