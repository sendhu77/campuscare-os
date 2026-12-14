# CampusCare v5.4 — Smart Campus Issue Reporting & Maintenance Management System

Built with **HTML5, CSS3, JavaScript**, and **Node.js (v22.13+)** using Node's built-in SQLite (`node:sqlite`), Server-Sent Events (SSE), and automatic Turso cloud persistence (`@libsql/client`).

## Quick Start

1. Extract **campuscare-os-complete.zip** and open Command Prompt inside the `campuscare-os` folder:
   ```cmd
   npm install
   npm start
   ```
2. Open **http://localhost:3000** in your browser.
3. Choose your role button on the login screen (**Admin**, **Student**, or **Technician**):
   - **Admin:** `admin@campus.edu` / `admin123` → Add your Buildings, Rooms, and Technicians in **Campus Setup**.
   - **Student:** Switch to the **Student** button and click **Student Sign Up** to create a student account.
   - **Technician:** Switch to the **Technician** button and sign in using the email & password created by the Admin.

## Cloud Persistence on Render (Permanent Data)
Set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` in Render's **Environment** tab so all buildings, rooms, technicians, users, and complaints persist permanently across free-tier restarts.
