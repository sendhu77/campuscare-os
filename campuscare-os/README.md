# CampusCare v5.4 — Smart Campus Issue Reporting & Maintenance Management System

Built with **HTML5, CSS3, JavaScript**, and **Node.js (v22.13+)** using Node's built-in SQLite (`node:sqlite`) and Server-Sent Events (SSE) with zero external packages.

## Quick Start

1. Stop any running older server in Command Prompt (`Ctrl + C`).
2. Extract **campuscare-os-v5.4.zip** and open Command Prompt inside the `campuscare-os` folder:
   ```cmd
   npm start
   ```
3. Open **http://localhost:3000** in your browser.
4. Choose your role button on the login screen (**Admin**, **Student**, or **Technician**):
   - **Admin:** `admin@campus.edu` / `admin123` → Add your Buildings, Rooms, and Technicians in **Campus Setup**.
   - **Student:** Switch to the **Student** button and click **Student Sign Up** to create a student account.
   - **Technician:** Switch to the **Technician** button and sign in using the email & password created by the Admin.
