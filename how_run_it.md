# How to Run It — Complete Step-by-Step Guide

> Copy-paste runbook for running the **Vardhman School Uniforms Backend** and the **Expo Admin App** from scratch — on Windows PowerShell (with macOS/Linux notes), Android Emulator, or a real physical phone.
>
> **Companion docs:** [README.md](./README.md) · [HANDOVER.md](./HANDOVER.md) · [openapi.yaml](./openapi.yaml) · [verification/final.md](./verification/final.md)

---

## 0. Prerequisites

Install these once on your machine:
- **Node.js** `>= 22.13.0` (`node -v`)
- **npm** `>= 9` (`npm -v`)
- **PostgreSQL URL** (Neon, Supabase, RDS, or local Postgres)
- For mobile testing:
  - **Android Emulator** (Android Studio), **OR**
  - **Physical Android phone** with **Expo Go** (matching SDK 58) + **`cloudflared`** (`winget install --id Cloudflare.cloudflared`)

---

## 1. First-Time Backend Setup

### Step 1 — Install Dependencies
```powershell
cd C:\vardhman\VARDHMAN-ADMIN\backend
npm install
```

### Step 2 — Create `backend/.env`
```powershell
# Windows PowerShell
copy .env.example .env

# macOS / Linux
# cp .env.example .env
```

### Step 3 — Generate 3 Distinct Random Secrets (4 If Using Razorpay)
Run this command **3 times** (4 if setting `RAZORPAY_WEBHOOK_SECRET`) and paste each unique output into `backend/.env`:
```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Minimum required keys in `backend/.env` to boot locally:
```env
NODE_ENV=development
PORT=4000
DATABASE_URL=postgresql://<user>:<pass>@<host>/<db>?sslmode=require
CORS_ORIGINS=http://localhost:3000,http://localhost:8081

JWT_ACCESS_SECRET=<paste-random-64-hex-1>
JWT_REFRESH_SECRET=<paste-random-64-hex-2>
OTP_HASH_SECRET=<paste-random-64-hex-3>

# Optional first admin account created by prisma:seed
SEED_ADMIN_NAME="Vardhman Admin"
SEED_ADMIN_EMAIL="admin@example.com"
SEED_ADMIN_PASSWORD="ChangeMeStrong@123"

# Local private-bucket image proxy (Backblaze B2 dev setup)
STORAGE_PUBLIC_BASE_URL=http://localhost:4000/api/v1/uploads/files
```
*(Never commit `backend/.env`. Keep `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and `OTP_HASH_SECRET` distinct and at least 32 characters each.)*

### Step 4 — Generate Prisma Client, Apply Migrations & Seed
```powershell
cd C:\vardhman\VARDHMAN-ADMIN\backend
npm run prisma:generate
npm run prisma:migrate:deploy     # Dev changes: npm run prisma:migrate
npm run prisma:seed               # Seeds 7 canonical categories + optional SEED_ADMIN_*
```
*(If `prisma:migrate:deploy` fails against a pooled Neon URL, temporarily use the non-pooled host — same host without `-pooler`.)*

---

## 2. Run the Backend Only

```powershell
cd C:\vardhman\VARDHMAN-ADMIN\backend
npm run dev
```
Expected log:
```text
Vardhman backend server started  (port: 4000, env: development)
```

Verify in your browser or PowerShell:
```powershell
Invoke-WebRequest http://localhost:4000/api/v1/health -UseBasicParsing | Select-Object -ExpandProperty Content
# Expect: {"status":"ok","db":"up",...}
```

Quick public endpoint checks:
- `http://localhost:4000/api/v1/categories` (7 canonical uniform categories)
- `http://localhost:4000/api/v1/schools` (visible partner schools)
- `http://localhost:4000/api/v1/products` (published products only; drafts return `404` on `/:id`)

---

## 3. Run the Backend + Expo Admin App (Android Emulator)

### Terminal 1 — Start Backend
```powershell
cd C:\vardhman\VARDHMAN-ADMIN\backend
npm run dev
```

### Terminal 2 — Install & Start Expo Admin App (Live Mode)
```powershell
cd C:\vardhman\VARDHMAN-ADMIN
npm ci

# Windows PowerShell
$env:EXPO_PUBLIC_USE_MOCK_DATA="false"
$env:EXPO_PUBLIC_API_BASE_URL="http://10.0.2.2:4000"
npx expo start --android -c

# macOS / Linux (Bash)
# EXPO_PUBLIC_USE_MOCK_DATA=false EXPO_PUBLIC_API_BASE_URL=http://10.0.2.2:4000 npx expo start --android -c
```
*(Always use `10.0.2.2` on the Android Emulator — `localhost` points to the emulator itself.)*

---

## 4. Run the Backend + Expo Admin App (Physical Phone via Free HTTPS Tunnel)

Why a tunnel? `localhost` cannot reach your PC from a phone, and our backend image validator intentionally blocks raw LAN IPs (`http://192.168.x.x`) over HTTP.

### One-Time Install
```powershell
winget install --id Cloudflare.cloudflared
```
*(Open a new PowerShell window afterward so `cloudflared` is on `PATH`.)*

### Terminal 1 — Start Cloudflare Quick Tunnel (Keep Open)
```powershell
cloudflared tunnel --url http://localhost:4000
```
Copy the printed URL: `https://<random-name>.trycloudflare.com`

### Step A — Update `backend/.env` Temporarily
Change **only** this line in `backend/.env`:
```env
STORAGE_PUBLIC_BASE_URL=https://<random-name>.trycloudflare.com/api/v1/uploads/files
```

### Terminal 2 — Start Backend
```powershell
cd C:\vardhman\VARDHMAN-ADMIN\backend
npm run dev
```
Quick phone-browser check: open `https://<random-name>.trycloudflare.com/api/v1/health` (must return `200` + `"status":"ok"`).

### Terminal 3 — Start Expo Go
```powershell
cd C:\vardhman\VARDHMAN-ADMIN
$env:EXPO_PUBLIC_USE_MOCK_DATA="false"
$env:EXPO_PUBLIC_API_BASE_URL="https://<random-name>.trycloudflare.com"
npx expo start -c
```
Scan the QR code in **Expo Go** on your phone. Sign in with `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` from `backend/.env`.

Confirm on the login screen: pill says **`LIVE BACKEND CONNECTED`**. Inside the app, the header badge says green **`LIVE`** (not `DEMO`).

---

## 5. Run Demo Preview Mode (No Backend Needed)

If a designer/reviewer just wants to preview the UI offline with sample data:
```powershell
cd C:\vardhman\VARDHMAN-ADMIN
$env:EXPO_PUBLIC_USE_MOCK_DATA="true"
npx expo start -c
```
Sign in with `admin@vardhman.demo` (any 4+ char password) or tap **DEMO ADMIN** / **DEMO STAFF**.

---

## 6. How to Run Checks, Tests & Builds

### Backend Checks
```powershell
cd C:\vardhman\VARDHMAN-ADMIN\backend
npm run typecheck    # TypeScript check (exit 0)
npm test             # Runs all 33 Vitest files / 102 tests (no DB or internet needed)
npm run build        # prisma generate && tsc -> outputs dist/
npm audit --omit=dev # Production dependency audit (NEVER run npm audit fix --force)
```
*(If `prisma generate` throws `EPERM` on `query_engine-windows.dll.node`, stop the running `npm run dev` server first. For compile-only checks while it runs, use `npx tsc`.)*

### Expo Admin App Checks
```powershell
cd C:\vardhman\VARDHMAN-ADMIN
npx expo install --check
npx expo-doctor
```

### Run Compiled Production Backend Locally
```powershell
cd C:\vardhman\VARDHMAN-ADMIN\backend
npm run build
npm start
```

---

## 7. How to Stop Local Servers & Clean Up

Press **`Ctrl + C`** in each open terminal:
1. Expo terminal (`npx expo start`)
2. Backend terminal (`npm run dev`)
3. Cloudflare tunnel terminal (`cloudflared`)

If port `4000` or `cloudflared` stays stuck open:
```powershell
Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force
Get-NetTCPConnection -LocalPort 4000 -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

**After physical-phone testing:**
1. Revert `STORAGE_PUBLIC_BASE_URL` in `backend/.env` back to:
   ```env
   STORAGE_PUBLIC_BASE_URL=http://localhost:4000/api/v1/uploads/files
   ```
2. Delete any temporary test schools/products you created from the app (they write to your real DB and Backblaze B2 bucket).

---

## 8. Production Deployment Commands (Host Server)

Set all production env vars first (`NODE_ENV=production`, `TRUST_PROXY=1`, exact HTTPS `CORS_ORIGINS`, fresh secrets, real `STORAGE_PUBLIC_BASE_URL`, verified `EMAIL_FROM`, DLT SMS vendor, live Razorpay keys), then:

```bash
# Build
cd backend && npm ci && npm run build

# Migrate (run once per deploy before booting traffic)
cd backend && npm run prisma:migrate:deploy && npm run prisma:generate

# First-time seed only (safe to re-run, idempotent)
cd backend && npm run prisma:seed

# Start
cd backend && npm start
```

---

## 9. Quick Troubleshooting

| Issue | Fix |
| :--- | :--- |
| `Unable to resolve "@/components/layout"` | Ensure **both** `tsconfig.json` and `jsconfig.json` at repo root have `"paths": { "@/*": ["./src/*"] }`, then run `npx expo start -c` |
| `Invalid environment configuration` on boot | Check `backend/.env`: `DATABASE_URL` set, and 3 distinct 32+ char secrets |
| `Image URL must be a valid https:// URL` | In dev, use `http://localhost:4000`, `http://127.0.0.1:4000`, `http://10.0.2.2:4000`, or an `https://` tunnel URL. Production strictly requires `https://` |
| Images fail to decode on phone | Ensure `expo-file-system` is installed and you restarted Expo with `-c`; re-upload any old broken image |
| `prisma generate` fails with `EPERM` on Windows | Stop `npm run dev` before running `prisma generate` |
| `429 RATE_LIMITED` behind Render/Railway/Nginx | Set `TRUST_PROXY=1` in production `.env` |
| `X-Forwarded-For` warning behind `cloudflared` | Safe to ignore locally, or temporarily set `TRUST_PROXY=1` |
| `Cannot find type definition file for 'react'` in `backend/` | Keep `"typeRoots": ["./node_modules/@types"]` in `backend/tsconfig.json` |
