# Vardhman School Uniforms — Complete Backend Handover & Engineering Handbook

> **Last updated:** 27 December 2026  
> **Handover Boundary:** **Backend engineering & Admin App live integration verified.** All 14 backend modules, 12 database migrations, **102 automated tests (33 files)**, OpenAPI contract, service adapters, Expo Admin App live wiring, and physical-phone E2E testing are complete and verified. From this point forward, the **frontend & deployment team** owns: (1) Next.js customer website integration, (2) switching dev accounts/keys to production vendor accounts, and (3) hosting/deploying the backend and frontends.  
> **Audience:** Frontend developers, backend interns, QA engineers, and DevOps deploying this project.  
> **Goal:** Explain **every piece, every rule, and every copy-pasteable command** from `git clone` to live production — without needing to ask or guess anything.  
> **Current status:** **14 / 14 feature modules implemented**, **12 Prisma migrations applied on Neon PostgreSQL**, **33 / 33 Vitest test files (102 / 102 tests) passing**, **all external dev/test integrations live-verified** (Neon DB, Backblaze B2 private bucket + proxy, Razorpay test mode, Resend email, TextBee SMS), **Expo Admin App wired & verified on a physical Android phone** (`expo-doctor` 20/20, Android bundle 1,367 modules).  
> **Companion files:** [README.md](./README.md) (quick setup & vendor swaps) · [openapi.yaml](./openapi.yaml) (OpenAPI 3.1.0 contract — 62 paths / 80 operations) · [verification/final.md](./verification/final.md) (full integration & physical-phone verification report) · [.env.example](./.env.example)

---

## 0. Complete Copy-Paste Command Playbook (Clone → Deploy → Verify)

Everything the receiving team needs to run, test, deploy, inspect, and maintain both the **backend** and the **Expo admin app**.

### A. Clone the Repo
```bash
git clone <your-repo-url>
cd VARDHMAN-ADMIN
```

### B. Generate Fresh Random Secrets (Run 4 Times — 1 Per Secret)
```bash
# Run this 4 times to generate:
# 1. JWT_ACCESS_SECRET  2. JWT_REFRESH_SECRET  3. OTP_HASH_SECRET  4. RAZORPAY_WEBHOOK_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
*(Never commit secrets or share them in chat/email — paste them straight into `.env` or your hosting dashboard.)*

### C. Backend — Local Development (First Time)
```bash
cd backend
npm install

# Copy env template:
copy .env.example .env       # Windows CMD / PowerShell
# cp .env.example .env       # macOS / Linux

# Fill backend/.env: DATABASE_URL, CORS_ORIGINS, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, OTP_HASH_SECRET, SEED_ADMIN_*

npm run prisma:generate      # Generates Prisma Client from prisma/schema.prisma
npm run prisma:migrate       # Creates/applies migrations on your dev database
npm run prisma:seed          # Seeds 7 canonical categories + first admin user (from SEED_ADMIN_*)
npm run dev                  # Starts watch server on http://localhost:4000
```

### D. Backend — Tests, Typecheck, Build & Security Audit
```bash
cd backend
npm run typecheck            # TypeScript check (must exit 0)
npm test                     # Runs all 33 Vitest test files (102 tests; no DB/internet needed)
npm run test:watch           # Watch mode while coding
npm run build                # Runs prisma generate && tsc -> outputs dist/
npm audit --omit=dev         # Check production runtime dependencies only (do NOT run --force!)
```

### E. Backend — Staging / Production Deployment Commands
Set all production environment variables in your host (Render / Railway / Fly.io / EC2 / Docker) first (see [Section 11](#11-complete-environment-variable-reference-env)), then configure:

- **Build command:**
  ```bash
  cd backend && npm ci && npm run build
  ```
- **Release / pre-start migration command (run once per deploy before booting traffic):**
  ```bash
  cd backend && npm run prisma:migrate:deploy && npm run prisma:generate
  ```
- **First-time-only seed command (safe to re-run, idempotent):**
  ```bash
  cd backend && npm run prisma:seed
  ```
- **Start command:**
  ```bash
  cd backend && npm start
  ```

*(If your host only gives you one combined start command, use: `cd backend && npm run prisma:migrate:deploy && npm run prisma:generate && npm start`.)*

### F. Database Inspection, Backups & Restore Drill
```bash
cd backend

# Check which migrations are applied on the target DB
npx prisma migrate status

# Open visual database browser (local/staging only — NEVER expose publicly!)
npx prisma studio

# Manual PostgreSQL backup (requires PostgreSQL client tools / pg_dump)
pg_dump "$DATABASE_URL" --format=custom --file=vardhman_backup.dump

# Restore drill into a TEMPORARY staging database (never overwrite production!)
pg_restore --clean --if-exists --no-owner --dbname="$TEMP_DATABASE_URL" vardhman_backup.dump
```

### G. Local Webhook Testing (Razorpay → Your Laptop)
Razorpay cannot reach `http://localhost:4000`. To test real Razorpay webhooks locally:
```bash
# Terminal 1: start backend
cd backend && npm run dev

# Terminal 2: open HTTPS tunnel to port 4000
npx ngrok http 4000
# Copy the https://<id>.ngrok-free.app URL into Razorpay Dashboard:
#   Webhook URL: https://<id>.ngrok-free.app/api/v1/payments/webhook
#   Secret: exact RAZORPAY_WEBHOOK_SECRET from backend/.env
#   Events: payment.captured, order.paid, payment.failed, refund.processed
```

### H. Expo Admin App (Frontend Team — Run From Repo Root)
```bash
cd VARDHMAN-ADMIN            # Repo root (NOT backend/)
npm ci                       # Clean install (do NOT use --legacy-peer-deps)
npx expo install --check     # Verify SDK 58 dependency alignment
npx expo-doctor              # Verify project health (20/20 checks)
npx expo start               # Start Expo dev server (add --android / --ios / --web as needed)

# Build Android preview APK (uses root .easignore so backend/ is excluded automatically!)
npx eas-cli@latest build --platform android --profile preview
```

### I. Quick API Verification Commands (Local or Deployed)

**macOS / Linux / Git Bash:**
```bash
API="https://<your-api-domain>"   # or http://localhost:4000

curl -i "$API/api/v1/health"
curl -i "$API/api/v1/categories"
curl -i "$API/api/v1/admin/dashboard/summary"                     # Expect 401
curl -i -X POST "$API/api/v1/payments/webhook" -H "Content-Type: application/json" -d '{}'   # Expect 400
```

**Windows PowerShell:**
```powershell
$API = "http://localhost:4000"    # or https://<your-api-domain>

Invoke-WebRequest "$API/api/v1/health" -UseBasicParsing
Invoke-WebRequest "$API/api/v1/categories" -UseBasicParsing
curl.exe -i "$API/api/v1/admin/dashboard/summary"
curl.exe -i -X POST "$API/api/v1/payments/webhook" -H "Content-Type: application/json" -d "{}"
```

### J. What Remains for the Receiving Team (Backend Sign-Off Summary)
- **Done (no more backend coding required for MVP):** Modules 1–14, PostgreSQL schema + 12 migrations + `CHECK` constraints + `order_number_seq`, `openapi.yaml`, `README.md`, `HANDOVER.md`, `verification/final.md`, **102 passing tests (33 files)**, live dev/test provider adapters (Neon, Backblaze B2 proxy, Razorpay test mode, Resend email, TextBee SMS), and **Expo Admin App live wiring verified on a physical Android phone**.
- **Owned by frontend / DevOps team:**
  1. Provision production infrastructure & fill real production `.env` secrets.
  2. Switch **TextBee → DLT-registered Indian SMS vendor** (MSG91 / 2Factor / Fast2SMS) before real customer OTP/SMS traffic.
  3. Verify a custom domain in **Resend** and update `EMAIL_FROM`.
  4. Switch **Razorpay** from `rzp_test_` → `rzp_live_` and register the production webhook URL.
  5. Finish the client-side updates in **Next.js** and **Expo Admin App** ([Section 13](#13-separate-frontend-bugs--tasks-still-pending)).
  6. Confirm open client policies & real catalog seed data ([Section 18](#18-open-client-business-decisions)).

---

## Table of Contents

0. [Complete Copy-Paste Command Playbook (Clone → Deploy → Verify)](#0-complete-copy-paste-command-playbook-clone--deploy--verify)
1. [Big Picture: What This Backend Does](#1-big-picture-what-this-backend-does)
2. [Repository Layout (Monorepo Explained)](#2-repository-layout-monorepo-explained)
3. [How the Architecture Works (Layered Pattern)](#3-how-the-architecture-works-layered-pattern)
4. [Life of a Single HTTP Request (Step by Step)](#4-life-of-a-single-http-request-step-by-step)
5. [Core Rules Every Developer Must Follow (And Why)](#5-core-rules-every-developer-must-follow-and-why)
6. [Database Schema, Migrations & Safety Constraints](#6-database-schema-migrations--safety-constraints)
7. [Module-by-Module Deep Dive (Modules 1 to 14)](#7-module-by-module-deep-dive-modules-1-to-14)
   - [Module 1 — Base, Config, Logging & Health](#module-1--base-config-logging--health)
   - [Module 2 — Authentication, Sessions & Roles (RBAC)](#module-2--authentication-sessions--roles-rbac)
   - [Module 3 — Image Uploads & Private-Bucket Proxy](#module-3--image-uploads--private-bucket-proxy)
   - [Module 4 — Schools](#module-4--schools)
   - [Module 5 — Catalog (Categories, Products, Variants & Images)](#module-5--catalog-categories-products-variants--images)
   - [Module 6 — Inventory & Concurrency-Safe Stock Reservation](#module-6--inventory--concurrency-safe-stock-reservation)
   - [Module 7 — Customer Profile, Addresses, Cart & Wishlist](#module-7--customer-profile-addresses-cart--wishlist)
   - [Module 8 — Offers (Coupons), Bundles, Banners & Shop Settings](#module-8--offers-coupons-bundles-banners--shop-settings)
   - [Module 9 — Checkout, Pricing, Idempotency & Orders](#module-9--checkout-pricing-idempotency--orders)
   - [Module 10 — Payments (Razorpay, Webhooks, Timeout & Late Payments)](#module-10--payments-razorpay-webhooks-timeout--late-payments)
   - [Module 11 — Cancel, Exchange, Refund & PDF Invoice](#module-11--cancel-exchange-refund--pdf-invoice)
   - [Module 12 — Notifications (Staff Alerts & Outbox Retry Worker)](#module-12--notifications-staff-alerts--outbox-retry-worker)
   - [Module 13 — Dashboard KPIs (IST Timezone)](#module-13--dashboard-kpis-ist-timezone)
   - [Module 14 — Staff Management & Immutable Audit Logs](#module-14--staff-management--immutable-audit-logs)
8. [Background Workers Explained](#8-background-workers-explained)
9. [Security Design (What Protects This API)](#9-security-design-what-protects-this-api)
10. [External Services: Current Dev Setup vs Production](#10-external-services-current-dev-setup-vs-production)
11. [Complete Environment Variable Reference (`.env`)](#11-complete-environment-variable-reference-env)
12. [Frontend Integration Guide (Next.js & Expo Admin App)](#12-frontend-integration-guide-nextjs--expo-admin-app)
13. [Separate Frontend Bugs / Tasks Still Pending](#13-separate-frontend-bugs--tasks-still-pending)
14. [Running Locally & Understanding Tests](#14-running-locally--understanding-tests)
15. [How to Add a New Feature Safely (Intern Recipe)](#15-how-to-add-a-new-feature-safely-intern-recipe)
16. [Production Deployment, Backups & Dependency Audit](#16-production-deployment-backups--dependency-audit)
17. [Troubleshooting & Debugging Playbook](#17-troubleshooting--debugging-playbook)
18. [Open Client Business Decisions](#18-open-client-business-decisions)
19. [Day-1 Post-Deploy Smoke Test Checklist](#19-day-1-post-deploy-smoke-test-checklist)

---

## 1. Big Picture: What This Backend Does

Vardhman School Uniforms has **two client apps** and **one shared backend**:

```mermaid
flowchart LR
  Web["Customer Website (Next.js)"] -->|HTTPS + httpOnly Cookies + X-CSRF-Token| API["Backend REST API (/api/v1)"]
  Admin["Admin Mobile App (Expo React Native)"] -->|HTTPS + Bearer JWT| API
  RZPWebhook["Razorpay Servers"] -->|POST /payments/webhook + Raw HMAC| API

  API --> DB["PostgreSQL (Prisma + Neon)"]
  API --> Storage["Object Storage (Backblaze B2 / S3 / R2)"]
  API --> RZP["Razorpay API (Orders & Refunds)"]
  API --> Email["Resend Email API"]
  API --> SMS["TextBee SMS (Dev) / DLT SMS (Prod)"]
  API --> Sentry["Sentry Error Tracking"]
```

Before this backend existed, both apps used hardcoded sample arrays. This backend replaces all sample data with **one real PostgreSQL database**, enforces **security and stock accuracy on the server**, and guarantees that **money, inventory, and orders never drift out of sync** even when two users click "Buy" or a payment webhook fires twice at the exact same millisecond.

### What Is Verified Right Now
| Check | Status | Details |
| :--- | :--- | :--- |
| TypeScript (`npm run typecheck`) | **PASS** | `0` errors (`tsc --noEmit`) |
| Production build (`npm run build`) | **PASS** | `prisma generate && tsc` compiles cleanly to `dist/` |
| Automated tests (`npm test`) | **PASS** | **33 / 33 test files, 102 / 102 tests** |
| Database migrations | **PASS** | All **12 migrations** applied on Neon PostgreSQL |
| Live concurrency race tests | **PASS** | Last-unit stock oversell, duplicate concurrent webhooks, concurrent over-refund, `FOR UPDATE SKIP LOCKED` worker claim |
| Live Backblaze B2 upload + proxy | **PASS** | Presign → direct `PUT 200` → proxy `GET 200` (exact bytes) |
| Live Razorpay Test Mode | **PASS** | Real `POST /v1/orders` (`order_UFgf9DMhM1koZR`, `INR`) |
| Live Resend Email | **PASS** | Sent & confirmed received in inbox |
| Live TextBee SMS | **PASS** | Sent to test phone & confirmed received |
| Git hygiene | **PASS** | `.env`, `backend/.env`, `node_modules/`, and `dist/` are gitignored |

---

## 2. Repository Layout (Monorepo Explained)

The backend lives **inside** the `VARDHMAN-ADMIN` repo under `backend/`. Both apps share one repository so specs stay close, while their dependencies and builds stay isolated.

```text
VARDHMAN-ADMIN/
├── .gitignore              # Single root gitignore controlling BOTH mobile & backend
├── .easignore              # Tells Expo EAS builds to SKIP backend/ and product_scope/
├── jsconfig.json           # Excludes backend/ so mobile editor IntelliSense never mixes @/* paths
├── .env.example            # Public mobile vars (EXPO_PUBLIC_*) — NOT secret!
├── package.json            # Expo mobile app dependencies (DO NOT install backend deps here)
├── src/                    # Expo React Native Admin App source code
├── product_scope/          # Gitignored planning docs & original Vardhman_Backend_Work.docx
└── backend/                # Standalone Node.js + TypeScript REST API
    ├── openapi.yaml        # OpenAPI 3.1.0 spec (62 paths / 80 operations)
    ├── README.md           # Quick start, deploy checklist & vendor swap guide
    ├── HANDOVER.md         # This handbook
    ├── package.json        # Backend-only dependencies & scripts
    ├── tsconfig.json       # Strict TypeScript compilation config -> dist/
    ├── vitest.config.ts    # Vitest test runner configuration
    ├── .env.example        # Template listing every backend env key (safe to commit)
    ├── .env                # Real local secrets (GITIGNORED — NEVER commit!)
    ├── prisma/
    │   ├── schema.prisma   # Single source of truth for DB tables, enums, indexes & relations
    │   ├── migrations/     # 12 SQL migration folders (including sequences & CHECK constraints)
    │   └── seed.ts         # Seeds 7 canonical categories + optional first admin user
    └── src/
        ├── instrument.ts   # Sentry init + header scrubbing (MUST be import #1 in server.ts)
        ├── server.ts       # Dependency Injection root: builds repos/services/controllers, starts jobs
        ├── app.ts          # Builds the Express app (middlewares, routes, 404, error handler)
        ├── config/
        │   └── unifiedConfig.ts   # Zod-validated env loader (ONLY file allowed to read process.env)
        ├── controllers/    # Thin HTTP handlers (all extend BaseController)
        ├── services/       # Business logic & external API adapters (unit-testable without Express/DB)
        ├── repositories/   # Prisma queries & ACID transactions
        ├── routes/         # Express route definitions + middleware chains
        ├── middleware/     # requestId, httpLogger, validate, auth, role, csrf, rateLimit, notFound, error
        ├── validators/     # Zod 4 input schemas (body, query, params)
        ├── jobs/           # Background interval workers (paymentTimeoutJob, notificationWorkerJob)
        ├── types/          # Shared TypeScript types (api.ts, auth.ts)
        ├── utils/          # Pure helpers (AppError, crypto, jwt, cookies, money, sku, slug, pdfInvoice, etc.)
        └── tests/
            ├── unit/       # Fast mocked tests for services, helpers, and external adapters
            └── integration/# Supertest HTTP tests covering auth, RBAC, validation, headers & routes
```

### Important Rule About `.env` Files
There are **two `.env` files on purpose**:
- **Root `.env` (Expo Mobile App):** Only public settings (`EXPO_PUBLIC_API_BASE_URL`, `EXPO_PUBLIC_USE_MOCK_DATA`). Anything starting with `EXPO_PUBLIC_` gets **baked into the APK**, so **never** put secrets there.
- **`backend/.env` (Node.js Server):** Private server secrets (`DATABASE_URL`, `JWT_*`, `RAZORPAY_*`, `STORAGE_*`, `EMAIL_API_KEY`, `SMS_API_KEY`). These **never** leave the server.

### What Must Be Done in the Root Repo (Expo Mobile Monorepo Setup)
Because `backend/` includes its own **`backend/.gitignore`**, it is completely safe as a **standalone repository**. Whenever `backend/` lives inside the root `VARDHMAN-ADMIN` Expo mobile repository, the root repo **must** maintain these files:

1. **`.easignore` (CRITICAL before any `eas build`):**  
   EAS Build uses `.easignore` *instead of* `.gitignore` when uploading source to Expo cloud servers. Copy all root `.gitignore` entries into `.easignore` and make sure these lines are included so server code and secrets are **never bundled into Android/iOS builds**:
   ```gitignore
   # Backend & specs (never upload to mobile build)
   backend/
   product_scope/

   # Local env files & secrets (do NOT add !.env.example negation if unneeded)
   .env
   .env.*

   # Dependencies, builds, logs & native keys
   node_modules/
   .expo/
   dist/
   web-build/
   logs/
   *.log
   coverage/
   *.jks
   *.keystore
   *.p8
   *.p12
   *.key
   *.pem
   google-services.json
   GoogleService-Info.plist
   /ios
   /android
   ```
2. **Root `.gitignore`:** Must ignore `.env`, `.env.*` (keeping `!.env.example`), `node_modules/`, `dist/`, `logs/`, `*.log`, `coverage/`, `/ios`, `/android`, and native signing keys.
3. **Root `jsconfig.json` & `tsconfig.json`:** Keep `"@/*": ["./src/*"]` and exclude `backend` in **both** files! If a bare `tsconfig.json` exists without `paths`, Expo/Metro overrides `jsconfig.json` and breaks `@/` imports (and `backend/tsconfig.json` sets `"typeRoots": ["./node_modules/@types"]` so React Native types never leak into Node builds):
   ```json
   {
     "compilerOptions": {
       "baseUrl": ".",
       "paths": { "@/*": ["./src/*"] }
     },
     "exclude": ["node_modules", "backend", "dist"]
   }
   ```
4. **Separate `package.json` files:** Never run `npm install <backend-pkg>` in the repo root, and never run `npx expo install` inside `backend/`.
5. **Standalone backend repo note:** When `backend/` is pushed to its own separate GitHub repository, `backend/.gitignore` sits at the root of that repo and automatically blocks `.env`, `.env.*` (allowing `.env.example`), `node_modules/`, `dist/`, `logs/`, `*.log`, `coverage/`, and `*.dump`.

---

## 3. How the Architecture Works (Layered Pattern)

Every module follows **strict layered architecture** with **constructor dependency injection (DI)**:

```text
Routes  ──►  Controllers  ──►  Services  ──►  Repositories  ──►  Prisma  ──►  PostgreSQL
```

| Layer | Allowed To Do | Forbidden To Do |
| :--- | :--- | :--- |
| **Routes** (`src/routes/*Routes.ts`) | Match URL + HTTP method, attach middleware (`auth`, `requireRole`, `validate`, `rateLimit`), wrap handler with `asyncErrorWrapper` | No business logic, no `if (stock < qty)`, no DB queries |
| **Controllers** (`src/controllers/*Controller.ts`) | Read validated request data (`req.body`, `res.locals.validated`), read `req.auth`, call a Service, send response via `BaseController` (`handleSuccess`, `handleList`) or stream binary files (`pdf`, `png`) | No Prisma imports, no business rules, no raw error formatting |
| **Services** (`src/services/*Service.ts`) | Enforce business rules, calculate prices/discounts, check state machines, throw `AppError`, call external provider interfaces (`PaymentGatewayProvider`, `StorageProvider`, `EmailSender`, `OtpSender`, `EventNotifier`, `AuditLogger`) | No Express `req`/`res`, no direct `prisma` imports (depends on `*Store` interfaces!) |
| **Repositories** (`src/repositories/*Repository.ts`) | Run Prisma queries, `prisma.$transaction`, raw SQL (`UPDATE ... WHERE`, `FOR UPDATE SKIP LOCKED`, `nextval`), map DB errors like `P2002` | No HTTP status codes in raw business rules (except domain conflicts like `409 OUT_OF_STOCK` / `INVALID_STATUS_TRANSITION`) |
| **Providers** (`storageProvider.ts`, `paymentGateway.ts`, `resendEmailSender.ts`, `textBeeSmsSender.ts`, `senders.ts`) | Talk to third-party APIs over HTTPS with `AbortSignal.timeout(10_000)` and mask PII in logs | Never leak raw API keys or silently swallow failures |

### Why Dependency Injection (DI) Matters for Interns
Notice how `src/server.ts` creates every repository, service, and controller and passes them into each other. Because `OrderService` receives an `OrderStore` interface (not a hardcoded global `prisma`), our unit tests can pass a **fake in-memory store** and run **98 tests in ~10 seconds without touching the internet or database**!

---

## 4. Life of a Single HTTP Request (Step by Step)

Here is the **exact order** a request passes through `src/app.ts` and the route stack:

```mermaid
flowchart TD
  Req["Incoming HTTP Request"] --> Sentry["instrument.ts (active from process boot)"]
  Sentry --> ReqId["1. requestIdMiddleware (assigns/echoes X-Request-Id)"]
  ReqId --> Logger["2. httpLoggerMiddleware (Pino logs, redacts secrets)"]
  Logger --> Helmet["3. helmet() (security response headers)"]
  Helmet --> CORS["4. cors() (strict CORS_ORIGINS allowlist; exposes X-Total-Count)"]
  CORS --> RL["5. Global rateLimit (120 req/min default; disabled in NODE_ENV=test)"]
  RL --> Raw["6. express.raw() ONLY on /api/v1/payments/webhook (256 KB max)"]
  Raw --> Json["7. express.json({ limit: '1mb' }) for all other routes"]
  Json --> Cookies["8. cookieParser()"]
  Cookies --> CSRF["9. csrfMiddleware (double-submit check for cookie mutations)"]
  CSRF --> Router["10. /api/v1 Router -> Route-specific limiter, auth, requireRole, validate"]
  Router --> Handler["11. Controller -> Service -> Repository -> PostgreSQL"]
  Handler --> Resp["2xx Bare JSON (+ X-Total-Count on lists) OR Binary Stream"]
  Router --> NF["notFoundMiddleware (404 NOT_FOUND)"]
  Handler --> Err["errorMiddleware -> { code, message, details } + Sentry on 5xx"]
  NF --> Err
```

### Key Subtle Details That Bite Beginners
1. **Why `express.raw()` MUST come before `express.json()` on `/api/v1/payments/webhook`:**  
   Razorpay computes its HMAC-SHA256 signature over the **exact bytes** it sent over the wire. If `express.json()` parsed it first and we later ran `JSON.stringify(req.body)`, even one space difference would break signature verification!
2. **Why `validateMiddleware` writes query/params to `res.locals.validated`:**  
   In **Express 5**, `req.query` is read-only (a getter). Trying to overwrite `req.query = parsed.data` crashes! That's why controllers read `(res.locals.validated?.query ?? {})`.
3. **Why `csrfMiddleware` skips Bearer token requests:**  
   CSRF only attacks browsers that automatically attach cookies (`vsu_access`). Mobile requests sending `Authorization: Bearer <token>` explicitly are immune to CSRF.
4. **Why `authMiddleware` queries the database on every authenticated request:**  
   If an admin disables a staff user (`active: false`), even a **non-expired 15-minute JWT** is rejected with `401 UNAUTHENTICATED` **immediately** on the very next request — no waiting 15 minutes for the token to expire!
5. **Why `errorMiddleware` never leaks stack traces:**  
   Operational `AppError`s return `{ code, message, details }` with the right HTTP status (`400`, `401`, `403`, `404`, `409`, `422`, `429`). Unexpected crashes report to **Sentry** and return a generic `500 INTERNAL_ERROR`.

---

## 5. Core Rules Every Developer Must Follow (And Why)

| Rule | Example | Why It Exists |
| :--- | :--- | :--- |
| **Bare JSON responses** | `GET /api/v1/categories` returns `[...]`, NOT `{ data: [...] }` | Matches the Next.js storefront & `Vardhman_Backend_Work.docx` contract |
| **Pagination header** | `?page=1&limit=20` → total in **`X-Total-Count`** header | Keeps response body a pure array while giving UI exact page counts |
| **Money = integer paise in DB, rupees in API** | `₹449.50` stored as `44950` (`Int`), returned as `449.5` | JavaScript floating-point math (`0.1 + 0.2 = 0.30000000000000004`) corrupts totals |
| **Sizes are always strings** | `"22"`, `"30"`, `"M"`, `"XL"` ordered by `sizeSortOrder` | `Number("M")` becomes `NaN`; leading zeros and text sizes break if cast to int |
| **Classes stored as codes** | `N`, `LKG`, `UKG`, `1` … `12` | Admin UI can display `Nursery` / `Class 1`, DB stays normalized & filterable |
| **7 canonical category slugs** | `shirts`, `trousers`, `skirts`, `blazers`, `sweaters`, `accessories`, `footwear` | Single taxonomy across website and admin app |
| **Order status mapping** | DB: `placed`, `packed`, `shipped`, `out_for_delivery` (`@map("out-for-delivery")`), `delivered`, `cancelled` | **Admin APIs serialize `placed` as `"new"`** (per docx & Admin App UI) |
| **Never trust client prices** | `POST /orders` ignores any `price`, `subtotal`, `discount`, `total`, `status`, `paymentStatus` in body | Prevents attackers from editing DevTools requests to buy a ₹1,200 blazer for ₹1 |
| **Soft delete catalog records** | `schools.deletedAt`, `products.deletedAt` | Old orders reference those rows via FK; hard deleting would break order history |
| **Immutable ledgers** | `stock_movements`, `order_events`, `audit_logs`, `payment_webhook_events` | Append-only history so disputes, theft, and stock errors can always be traced |
| **IDOR returns `404`, not `403`** | Customer B asks for Customer A's order → `404 NOT_FOUND` | Prevents attackers from discovering whether a UUID exists |
| **Single config source** | Read `process.env` **only** in `src/config/unifiedConfig.ts` | Fails fast at boot if config is invalid, keeps TypeScript types exact |
| **IST timezone for business days** | `Asia/Kolkata` (`+05:30`) in Dashboard & Notification `group` | Indian store days run `00:00–23:59 IST`, not UTC (midnight UTC is `05:30 AM IST`!) |

---

## 6. Database Schema, Migrations & Safety Constraints

### Applied Migrations (in exact chronological order)
1. `20261223160500_auth_module` — `UserRole`, `users`, `otp_codes`, `sessions`, `password_reset_tokens`
2. `20261223162835_uploads_module` — `UploadFolder`, `uploaded_assets`
3. `20261223171724_schools_module` — `SchoolBoard`, `schools`, `user_schools`
4. `20261223172246_catalog_module` — `Gender`, `categories`, `products`, `product_variants`, `product_images`
5. `20261223175432_inventory_module` — `stock_movements` + 4 `CHECK` constraints
6. `20261223180514_user_module` — `addresses`, `carts`, `cart_items`, `wishlists` + `CHECK` constraint
7. `20261223221704_content_module` — `CouponType`, `coupons`, `coupon_redemptions`, `bundles`, `bundle_items`, `banners`, `settings` + 4 `CHECK` constraints
8. `20261223222428_orders_module` — `OrderStatus`, `PaymentMethod`, `PaymentStatus`, `orders`, `order_items`, `order_events`, **`order_number_seq`** + 7 `CHECK` constraints
9. `20261223223923_payments_module` — `payments`, `payment_webhook_events` + 4 `CHECK` constraints
10. `20261223230813_after_sale_module` — `ExchangeStatus`, `RefundStatus`, `exchange_requests`, `refunds` + 2 `CHECK` constraints
11. `20261223232415_notifications_module` — notification/message enums, `notifications`, `notification_reads`, `outbound_messages` + 2 `CHECK` constraints
12. `20261223233122_staff_audit_module` — `audit_logs`

### Entity Relationship Overview

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ password_reset_tokens : has
  users ||--o{ addresses : owns
  users ||--o| carts : owns
  users ||--o{ wishlists : saves
  users ||--o{ user_schools : links
  schools ||--o{ user_schools : linked_to
  schools ||--o{ products : offers
  categories ||--o{ products : groups
  products ||--o{ product_variants : has_sizes
  products ||--o{ product_images : has_photos
  product_variants ||--o{ stock_movements : tracks
  carts ||--o{ cart_items : contains
  product_variants ||--o{ cart_items : references
  bundles ||--o{ bundle_items : contains
  products ||--o{ bundle_items : references
  coupons ||--o{ coupon_redemptions : redeemed_in
  users ||--o{ orders : places
  orders ||--o{ order_items : contains
  orders ||--o{ order_events : logs
  orders ||--o| payments : paid_by
  orders ||--o{ exchange_requests : has
  orders ||--o{ refunds : has
  payments ||--o{ refunds : refunded_via
  order_items ||--o{ exchange_requests : exchanged
  product_variants ||--o{ exchange_requests : requested_variant
  users ||--o{ notifications : receives
  notifications ||--o{ notification_reads : read_by
  users ||--o{ audit_logs : acted_by
```

### PostgreSQL `CHECK` Constraints & Sequence (Defense in Depth)
Even if a future developer writes a buggy query or runs manual SQL, PostgreSQL itself **physically blocks invalid states**:

- **Sequence:** `order_number_seq` (`START WITH 1001 INCREMENT BY 1`) → formatted as **`VU-1001`**, `VU-1002`, … (zero race conditions, unlike `COUNT(*) + 1`!).
- **`product_variants`:** `stock >= 0`, `reserved >= 0`, `reserved <= stock`
- **`stock_movements`:** `delta != 0`
- **`cart_items`:** `qty > 0`
- **`bundle_items`:** `qty > 0`
- **`coupons`:** `min_order >= 0`, `value > 0`
- **`settings`:** `id = 1` (singleton row!)
- **`orders`:** `subtotal >= 0`, `discount >= 0`, `discount <= subtotal`, `delivery_fee >= 0`, `total >= 0`
- **`order_items`:** `qty > 0`, `price >= 0`
- **`payments`:** `amount >= 0`, `refunded_amount >= 0`, `refunded_amount <= amount`, `currency = 'INR'`
- **`exchange_requests`:** `qty > 0`
- **`refunds`:** `amount > 0`
- **`outbound_messages`:** `attempts >= 0`, `max_attempts > 0`

> **Migration tip:** Prisma **cannot** express `CHECK` constraints or `CREATE SEQUENCE` in `schema.prisma`, so those SQL statements were appended manually inside each `migration.sql`. **Never delete or rewrite committed migrations!** And remember: `prisma migrate deploy` does **not** run `prisma generate` automatically — always run `npm run prisma:generate` (or `npm run build`) right after deploying migrations.

---

## 7. Module-by-Module Deep Dive (Modules 1 to 14)

### Module 1 — Base, Config, Logging & Health
- **What it solves:** Foundation shared by every endpoint — crash reporting, config validation, request tracing, security headers, CORS, rate limiting, and health checks.
- **Files:** `src/instrument.ts`, `src/config/unifiedConfig.ts`, `src/utils/{AppError,asyncErrorWrapper,logger,pagination,db}.ts`, `src/middleware/{requestIdMiddleware,httpLoggerMiddleware,validateMiddleware,notFoundMiddleware,errorMiddleware}.ts`, `src/controllers/{BaseController,HealthController}.ts`, `src/repositories/HealthRepository.ts`, `src/services/healthService.ts`, `src/routes/{healthRoutes,index}.ts`, `src/app.ts`, `src/server.ts`.
- **Endpoint:** `GET /api/v1/health` → runs `SELECT 1` on PostgreSQL; returns `200 { status: "ok", db: "up", uptimeSec, timestamp }` or `503` if DB is unreachable.
- **Why `import './instrument'` must stay line 1 of `server.ts`:** Sentry needs to patch Node/Express modules before they are imported.

---

### Module 2 — Authentication, Sessions & Roles (RBAC)
- **What it solves:** Two separate login methods for two different audiences + secure session rotation.
  - **Customers (Website):** Phone OTP (`+91...`) — no password to remember.
  - **Staff & Admins (Admin App):** Email + password (`bcryptjs`, 12 salt rounds) + forgot/reset password via email.
- **Files:** `src/utils/{crypto,jwt,cookies}.ts`, `src/validators/auth.schema.ts`, `src/services/{senders,authService}.ts`, `src/middleware/{authMiddleware,roleMiddleware,csrfMiddleware,rateLimitMiddleware}.ts`, `src/repositories/AuthRepository.ts`, `src/controllers/AuthController.ts`, `src/routes/authRoutes.ts`.
- **Endpoints:**
  - `POST /api/v1/auth/otp/request` (60s resend cooldown + 5/hour rate limit)
  - `POST /api/v1/auth/otp/verify` (6-digit CSPRNG OTP, HMAC-SHA256 hashed in DB, 5-min TTL, max attempts cap; auto-creates `customer` account on first verify)
  - `POST /api/v1/auth/login` (email + password; generic `401` on wrong email/password/disabled/customer account to prevent user enumeration!)
  - `POST /api/v1/auth/refresh` (refresh token rotation — **reuse of an already-revoked refresh token revokes ALL active sessions for that user!**)
  - `POST /api/v1/auth/logout` (revokes session + clears cookies)
  - `GET /api/v1/auth/me` (current authenticated user)
  - `POST /api/v1/auth/password/forgot` (**always returns generic `200`** so attackers can't probe which emails exist)
  - `POST /api/v1/auth/password/reset` (sets new password + **revokes all existing sessions**)
- **Security detail:** Three **distinct** secrets are enforced at boot (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `OTP_HASH_SECRET`) — `loadConfig()` throws if any two match!

---

### Module 3 — Image Uploads & Private-Bucket Proxy
- **What it solves:** Lets the Expo admin app upload product photos, school logos, and banners straight to object storage (never storing local `file://` phone paths in PostgreSQL!), while keeping a **₹0 free private Backblaze B2 bucket** working publicly via a hardened backend proxy.
- **Files:** `src/validators/upload.schema.ts`, `src/services/{storageProvider,uploadService}.ts`, `src/repositories/UploadRepository.ts`, `src/controllers/UploadController.ts`, `src/routes/uploadRoutes.ts`.
- **Endpoints:**
  - `POST /api/v1/admin/uploads/presign` (`staff`/`admin`, 30/min) — validates folder (`products`/`schools`/`banners`), MIME (`image/jpeg`, `image/png`, `image/webp` — **SVG blocked to prevent stored XSS!**), and size limit (`2 MB` schools, `5 MB` products/banners). Generates a server UUID object key (`products/<uuid>.png`) — **never trusts client filenames!** Saves row in `uploaded_assets` (`attachedAt: null`) for orphan cleanup (`UploadService.cleanupOrphaned()`).
  - `GET /api/v1/uploads/files/:folder/:filename` (public) — strict Zod regex allowlist (`folder` enum + UUID + `.jpg|.png|.webp` only, blocking `../` path traversal and bucket enumeration!). Streams image with `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: cross-origin`, and `Cache-Control: public, max-age=31536000, immutable`.
- **When images are attached:** Creating/updating a school, product, or banner calls `uploadService.markAttached(url)` so orphan cleanup knows which files are actually in use.

---

### Module 4 — Schools
- **What it solves:** Manages partner schools, visibility toggle (`showInCustomerApp`), soft delete, and links each school to its uniforms (`productCount` + `uniforms[]`).
- **Files:** `src/utils/slug.ts`, `src/validators/school.schema.ts`, `src/repositories/SchoolRepository.ts`, `src/services/schoolService.ts`, `src/controllers/SchoolController.ts`, `src/routes/schoolRoutes.ts`.
- **Endpoints:** `GET /schools`, `GET /schools/:slug`, `GET/POST /admin/schools`, `GET/PATCH/DELETE /admin/schools/:id`.
- **Key behavior:** Auto-generates unique `slug` and `shortName` if omitted. Public endpoints hide `showInCustomerApp: false` and `deletedAt != null`. Admin `DELETE` only sets `deletedAt`.

---

### Module 5 — Catalog (Categories, Products, Variants & Images)
- **What it solves:** Stores the product hierarchy: `categories` → `products` (`schoolId = null` means universal) → `product_variants` (size + color + SKU + price + MRP + stock + reserved) + `product_images`.
- **Files:** `src/utils/{money,sku}.ts`, `src/services/{cacheRevalidator,productFormatters,catalogService}.ts`, `src/validators/catalog.schema.ts`, `src/repositories/CatalogRepository.ts`, `src/controllers/CatalogController.ts`, `src/routes/catalogRoutes.ts`.
- **Endpoints:**
  - Public: `GET /categories`, `GET /products`, `GET /products/recommended` (**registered BEFORE `/:id`!**), `GET /products/:id`
  - Admin (`staff`/`admin`): `GET/POST /admin/categories`, `PATCH /admin/categories/:id`, `GET/POST /admin/products`, `GET/PATCH/DELETE /admin/products/:id`
- **Key rules:**
  - Server generates unique SKUs automatically.
  - Enforces `price <= mrp` (in integer paise in DB).
  - Draft products (`draft: true`) and products belonging to hidden/deleted schools stay hidden (`404`) on public routes.
  - Two distinct formatters in `productFormatters.ts`: `toWebsiteProductDto` (for Next.js) and `toAdminProductDto` (for Expo Admin App — returns `sizes: [{ variantId, size, stock }]`).
  - Mutations trigger `cacheRevalidator.revalidate(...)` (no-op unless `STOREFRONT_REVALIDATE_URL` & `SECRET` are set) and `auditService.log('PRODUCT_PRICE_UPDATED', ...)` when variant prices change.

---

### Module 6 — Inventory & Concurrency-Safe Stock Reservation
- **What it solves:** Prevents the classic e-commerce **oversell bug** where two buyers purchase the last unit simultaneously.
- **How `stock` vs `reserved` works (CRITICAL CONCEPT):**
  - `stock`: physical units sitting in the warehouse right now.
  - `reserved`: units temporarily held by placed/packed orders awaiting shipment (or waiting up to 15 min for online payment).
  - **Available to buy = `stock - reserved`.**
- **Exact lifecycle:**
  1. **Order placed (`reserveStock`):** Conditional SQL `UPDATE "product_variants" SET "reserved" = "reserved" + qty WHERE "id" = ... AND ("stock" - "reserved") >= qty`. If PostgreSQL updates `0` rows → throws `409 OUT_OF_STOCK`. **Items are sorted by `variantId` first** (`sortReservationItems`) so two multi-item carts locking the same two sizes in reverse order can **never deadlock**!
  2. **Order cancelled / payment timed out (`releaseReservedStock`):** Decrements `reserved` back down (available rises again). `stock` doesn't change because nothing ever left the warehouse.
  3. **Order shipped (`deductReservedOnShip`):** Decrements **both** `stock` and `reserved`, and appends a negative immutable row to `stock_movements`.
  4. **Manual restock / correction (`POST /admin/variants/:id/stock-adjustments`):** Atomically adjusts `stock`, refuses to reduce below `reserved`, writes `stock_movements`, triggers `LOW_STOCK` notification check, and writes `audit_logs` (`STOCK_ADJUSTED`).
- **Low-stock report:** `GET /admin/inventory/low-stock` returns every non-deleted variant where `(stock - reserved) <= lowStockThreshold` (default `5`).

---

### Module 7 — Customer Profile, Addresses, Cart & Wishlist
- **What it solves:** Moves guest browser-only data onto the server so a customer sees the exact same cart/wishlist/addresses on both phone and laptop.
- **Files:** `src/validators/user.schema.ts`, `src/repositories/UserRepository.ts`, `src/services/userService.ts`, `src/controllers/UserController.ts`, `src/routes/userRoutes.ts`.
- **Endpoints:** `GET/PUT /user/profile`, `GET/POST /user/addresses`, `PUT/DELETE /user/addresses/:id`, `GET/PUT /user/cart`, `GET/PUT /user/wishlist`.
- **Key behavior:**
  - `PUT /user/cart` supports `merge: true` so guest carts merge cleanly into the user's cart upon login.
  - `GET /user/cart` **always recalculates live price and available stock** from `product_variants` (never stores stale prices in `cart_items`!).
  - Strict `userId` scoping on every query — Customer B touching Customer A's address ID gets `404 NOT_FOUND`.

---

### Module 8 — Offers (Coupons), Bundles, Banners & Shop Settings
- **What it solves:** Lets the shop change discounts, homepage slides, uniform bundles, delivery fees, free-delivery thresholds, exchange window days, and daily revenue targets **without redeploying code**.
- **Files:** `src/validators/content.schema.ts`, `src/repositories/ContentRepository.ts`, `src/services/contentService.ts`, `src/controllers/ContentController.ts`, `src/routes/contentRoutes.ts`.
- **Endpoints:**
  - Public: `GET /banners`, `GET /bundles`, `GET /settings` (**hides `dailyRevenueTarget`!**)
  - Admin (`staff`/`admin`): `GET/POST /admin/coupons`, `PATCH /admin/coupons/:id`, `GET/POST /admin/bundles`, `PATCH /admin/bundles/:id`, `GET/POST /admin/banners`, `PATCH /admin/banners/:id`, `GET/PATCH /admin/settings`
- **Coupon rules (`validateAndComputeCouponDiscount`):** Checks `active`, `validFrom <= now <= validUntil`, `subtotal >= minOrder`, global `usageLimit`, and per-user `perUserLimit` (from `coupon_redemptions`). Percent discounts cap at `maxDiscount`; fixed discounts cap at `subtotal`. Any failure throws **`422 COUPON_INVALID`**.
- **Security rules:** Banner `imageUrl` must be `https://`; coupon `percent <= 100`; bundle `price <= mrp`. Singleton `settings` row always uses `id = 1` (enforced by SQL `CHECK`).

---

### Module 9 — Checkout, Pricing, Idempotency & Orders
- **What it solves:** Turns a cart into an immutable, concurrency-safe, server-priced order with a clean forward-only status machine.
- **Files:** `src/validators/order.schema.ts`, `src/repositories/OrderRepository.ts`, `src/services/orderService.ts`, `src/controllers/OrderController.ts`, `src/routes/orderRoutes.ts`.
- **Endpoints:**
  - Customer: `POST /checkout/quote`, `POST /orders` (**requires `Idempotency-Key`**), `GET /orders`, `GET /orders/:id`, `POST /orders/:id/reorder`
  - Admin (`staff`/`admin`): `GET /admin/orders/recent` (**registered BEFORE `/:id`!**), `GET /admin/orders`, `GET /admin/orders/:id`, `PATCH /admin/orders/:id/status`
- **Exact `POST /api/v1/orders` transaction walkthrough:**
  1. Validate `Idempotency-Key` header (`8–128` safe chars). If `(userId, idempotencyKey)` already exists → return existing order (`200`), **do not reserve stock twice**. (If online & `gatewayOrderId` was missing due to a previous network hiccup, retries Razorpay order creation safely!)
  2. Verify `addressId` belongs to `userId` (`404` otherwise).
  3. Merge duplicate `variantId` lines in request payload.
  4. Fetch live variant prices from DB (**Zod strip mode drops any client-sent `price`/`total`/`status`!**).
  5. Recompute `subtotal`, `discount` (coupon), `deliveryFee` (`0` when `subtotal - discount >= freeDeliveryAbove`), and `total` in integer paise.
  6. Inside **one atomic Prisma transaction**:
     - `reserveStock(tx, items)` (sorted by `variantId`, `409 OUT_OF_STOCK` if insufficient)
     - Generate `VU-<nextval('order_number_seq')>` order number
     - Insert `orders` row + `payments` row (`provider: 'cod' | 'razorpay'`, `status: 'pending'`) + immutable `order_items` snapshots (`nameSnapshot`, `imageSnapshot`, `size`, `schoolSnapshot`, `price`) + immutable `addressSnapshot` + initial `order_events` row
     - Record `coupon_redemptions` row if a coupon was applied
     - Delete purchased items from the customer's cart
  7. After commit, if `paymentMethod` is `upi`/`card`, call Razorpay (`createGatewayOrderForOrder`), save `gatewayOrderId`, and return `payment: { provider, gatewayOrderId, amount, currency, keyId }`.
  8. Best-effort hook: notify staff (`NEW_ORDER`) + enqueue customer confirmation SMS/email (`outbound_messages`).
- **Forward-only order state machine:**
  ```text
  placed (admin: "new") ──► packed ──► shipped ──► out-for-delivery ──► delivered
         │                    │
         └────────────────────┴──► cancelled
  ```
  - Disallowed jumps (e.g. `delivered → packed`, `shipped → cancelled`, `placed → delivered`) throw **`409 INVALID_STATUS_TRANSITION`**.
  - Optimistic SQL lock (`WHERE id = $1 AND status = $expected`) prevents concurrent double transitions.
  - `→ shipped`: calls `deductReservedOnShip` (writes `stock_movements`) + checks low stock.
  - `→ cancelled`: calls `releaseReservedStock`.
  - `→ delivered` on `cod`: sets both `orders.paymentStatus = 'paid'` and `payments.status = 'paid'`.
  - Every transition writes `order_events`, `audit_logs` (`ORDER_STATUS_UPDATED`), and enqueues customer SMS/email status update.

---

### Module 10 — Payments (Razorpay, Webhooks, Timeout & Late Payments)
- **What it solves:** Guarantees orders are **only** marked `paid` after cryptographic proof from Razorpay, protects against spoofed/duplicate webhooks, cleans up abandoned unpaid orders after 15 minutes, and safely handles late payments that arrive *after* timeout.
- **Files:** `src/validators/payment.schema.ts`, `src/services/{paymentGateway,paymentService}.ts`, `src/repositories/PaymentRepository.ts`, `src/controllers/PaymentController.ts`, `src/routes/paymentRoutes.ts`, `src/jobs/paymentTimeoutJob.ts`.
- **Endpoints:**
  - `POST /api/v1/payments/verify` (Customer, 20/min) — checks ownership (`404`), confirms `provider === 'razorpay'` (COD → `400`), confirms `razorpayOrderId === DB gatewayOrderId`, verifies timing-safe HMAC-SHA256 of `${gatewayOrderId}|${gatewayPaymentId}` using `RAZORPAY_KEY_SECRET` (bad → `400 PAYMENT_VERIFICATION_FAILED`), atomically marks `paid` (idempotent if webhook beat `/verify`!).
  - `POST /api/v1/payments/webhook` (no JWT/CSRF, 120/min) — hashes **exact raw `Buffer` bytes** with `RAZORPAY_WEBHOOK_SECRET` (bad/missing → `400 PAYMENT_VERIFICATION_FAILED`), deduplicates via `payment_webhook_events(provider, eventId)` (duplicate → `200 { received: true, duplicate: true }`).
- **Events handled:** `payment.captured`, `order.paid`, `payment.failed` (never downgrades already-`paid` orders!), `refund.processed` (updates `refundedAmount`, `partially_refunded` / `refunded`).
- **Amount check:** If webhook `amount` (paise) ≠ `payment.amount`, marks webhook event `failed`, alerts Sentry, and **refuses** to mark the order `paid`!
- **Late payment recovery (when webhook arrives after the 15-min timeout cancelled the order):**
  - **Case A — stock is still available:** re-reserves stock atomically (`reserveStock`), restores `order.status = 'placed'`, clears `cancelReason`, marks `paid`.
  - **Case B — stock sold out:** keeps order `cancelled`, marks `payment.needsManualRefund = true`, attempts `gateway.initiateRefund()` automatically if `supportsAutoRefund` is true (live Razorpay), otherwise leaves `needsManualRefund = true` + Sentry alert for ops.

---

### Module 11 — Cancel, Exchange, Refund & PDF Invoice
- **What it solves:** Complete after-sale lifecycle with exact stock and money accounting.
- **Files:** `src/utils/pdfInvoice.ts`, `src/validators/afterSale.schema.ts`, `src/repositories/AfterSaleRepository.ts`, `src/services/afterSaleService.ts`, `src/controllers/AfterSaleController.ts`, `src/routes/afterSaleRoutes.ts`.
- **Endpoints:**
  - `POST /api/v1/orders/:id/cancel` (Customer) — pre-ship only (`placed`/`packed`; post-ship → `409`). Releases reserved stock. If paid online, flags `payments.needsManualRefund = true` for **admin review** (matches docx — refund policy pending client confirmation).
  - `POST /api/v1/orders/:id/exchange` (Customer) — requires `status === 'delivered'`, within `settings.exchangeDays` of `delivered` event, `orderItemId` inside `orderId`, **same product only** (`requestedVariant.productId === originalVariant.productId` — blocks free upgrades to pricier products!), different variant, and `qty <= remainingExchangeableQty` (prevents double-exchanging the same item). Fires `EXCHANGE_REQUEST` staff alert.
  - `GET /api/v1/admin/exchanges` (`staff`/`admin`) — bare array + `X-Total-Count`.
  - `PATCH /api/v1/admin/exchanges/:id` (`staff`/`admin`) — forward-only (`requested → approved/rejected`, `approved → completed/rejected`):
    - `approved`: reserves replacement variant (`reserveStock`)
    - `approved → rejected`: releases replacement (`releaseReservedStock`)
    - `completed`: deducts replacement (`deductReservedOnShip` + `stock_movements`) and restocks returned item (`+qty` + `stock_movements`) when `restockReturned !== false`.
  - `POST /api/v1/admin/orders/:id/refund` (**`admin` only** — `staff` gets `403 FORBIDDEN`!, 10/min) — paid Razorpay orders only (`400` on COD/unpaid). Uses an **atomic conditional SQL update** (`WHERE amount - refunded_amount >= delta`) to reserve the refund balance **before** calling Razorpay, so two admins clicking Refund at the same time can **never** over-refund! On gateway failure, rolls back `refunded_amount` and marks `refunds.status = 'failed'`. On success, marks `processed`, updates `payments.status` / `orders.paymentStatus`, writes `order_events` and `audit_logs` (`REFUND_ISSUED`).
  - `GET /api/v1/orders/:id/invoice` (Customer own / `staff` / `admin`) — pure-JS `pdfkit` invoice built **only from immutable order snapshots** (never live catalog prices!), using `Rs.` ASCII currency, sanitized text (control chars stripped), sanitized `Content-Disposition` filename, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`. Omits GSTIN unless `SELLER_GSTIN` is set (never hardcodes fake GSTIN).

---

### Module 12 — Notifications (Staff Alerts & Outbox Retry Worker)
- **What it solves:** Gives staff an in-app **Alerts tab** with per-user read tracking, and sends customers order SMS/email reliably from a durable retry queue (no Redis required!).
- **Files:** `src/validators/notification.schema.ts`, `src/services/{notificationSender,resendEmailSender,textBeeSmsSender,notificationService}.ts`, `src/repositories/NotificationRepository.ts`, `src/controllers/NotificationController.ts`, `src/routes/notificationRoutes.ts`, `src/jobs/notificationWorkerJob.ts`.
- **Endpoints (`staff`/`admin`):**
  - `GET /api/v1/admin/notifications` — bare array + `X-Total-Count` with per-user `read` boolean and IST `group` (`TODAY`, `YESTERDAY`, `EARLIER`).
  - `POST /api/v1/admin/notifications/mark-all-read` (**registered BEFORE `/:id/read`!**)
  - `POST /api/v1/admin/notifications/:id/read` (idempotent upsert into `notification_reads`; `404` if missing/invisible).
- **Triggers wired into services (best-effort `try/catch → Sentry`, deduped via `dedupeKey`):**
  - New order (`created === true`): 1 `NEW_ORDER` staff alert + 1 `order_placed` customer SMS (or email fallback if phone is null).
  - Order status (`shipped`, `out-for-delivery`, `delivered`, `cancelled`): customer update message + low-stock check on `shipped`.
  - Low stock (`stock - reserved <= lowStockThreshold`): `LOW_STOCK` staff alert (deduped in **hourly buckets** `low_stock:<variantId>:<YYYY-MM-DDTHH>` to prevent spam).
  - Exchange request: `EXCHANGE_REQUEST` staff alert.
- **Note on push/in-app customer notifications:** `Vardhman_Backend_Work.docx` only specifies staff in-app Alerts + customer SMS/email (no FCM/Expo Push, no WhatsApp).

---

### Module 13 — Dashboard KPIs (IST Timezone)
- **What it solves:** Real daily numbers for the Admin App Home screen, computed strictly in **`Asia/Kolkata` (IST)**.
- **Files:** `src/repositories/DashboardRepository.ts`, `src/services/dashboardService.ts`, `src/controllers/DashboardController.ts`, `src/routes/dashboardRoutes.ts`.
- **Endpoint:** `GET /api/v1/admin/dashboard/summary` (`staff`/`admin`).
- **Response:** `{ ordersToday, ordersDiff, revenue, revenueDiff, activeSkus, schoolsCount, lowStockCount, targetPercent, actionItemsCount }`.
- **Eligibility rule (exact docx match):** Counts orders where `status != 'cancelled'` **AND** (`paymentStatus == 'paid'` **OR** `paymentMethod == 'cod'`). Unpaid online orders and cancelled orders are **excluded**.
- **`targetPercent`:** `Math.min(100, Math.round((todayRevenuePaise / dailyRevenueTargetPaise) * 100))` (`0` when target is `0`).
- **`actionItemsCount`:** `placed` orders + `requested` exchanges + `needsManualRefund = true` payments.

---

### Module 14 — Staff Management & Immutable Audit Logs
- **What it solves:** Controls who has `staff` or `admin` access and keeps an uneditable history of every sensitive change.
- **Files:** `src/validators/staff.schema.ts`, `src/repositories/{AuditRepository,StaffRepository}.ts`, `src/services/{auditService,staffService}.ts`, `src/controllers/StaffController.ts`, `src/routes/staffRoutes.ts`.
- **Endpoints (STRICTLY `admin` ONLY — `staff` & `customer` get `403 FORBIDDEN`):**
  - `GET /api/v1/admin/staff` — bare array + `X-Total-Count` (never returns `passwordHash`!)
  - `POST /api/v1/admin/staff` — invite with optional `password`; if omitted, generates random password hash and sends a password-setup link via email (`EmailSender`). Logs `STAFF_INVITED`.
  - `PATCH /api/v1/admin/staff/:id` — change `name`, `role`, or `active`.
    - **Self-lockout guard:** Admin cannot disable or demote themselves (`400`).
    - **Customer protection:** Customers cannot be fetched/modified via `/admin/staff` (`404`).
    - **Immediate revocation:** Disabling (`active: false`) or changing `role` revokes **ALL** active `sessions` in the same DB transaction!
- **Immutable `audit_logs` actions recorded:** `PRODUCT_PRICE_UPDATED`, `STOCK_ADJUSTED`, `ORDER_STATUS_UPDATED`, `REFUND_ISSUED`, `STAFF_INVITED`, `STAFF_UPDATED` (each with `actorId`, `entity`, `entityId`, `before`, `after`, `createdAt`).

---

## 8. Background Workers Explained

Both workers live inside `src/jobs/`, start in `src/server.ts` (disabled when `NODE_ENV === 'test'`), call `timer.unref()`, have an in-process **re-entrancy lock** (so slow ticks never overlap), and stop cleanly on `SIGINT`/`SIGTERM`:

| Worker | Interval Env Var | Default | What It Does | Multi-Server Safe? |
| :--- | :--- | :--- | :--- | :--- |
| **`paymentTimeoutJob`** | `PAYMENT_TIMEOUT_INTERVAL_MS` | `60000` (60s) | Finds unpaid Razorpay orders older than `PAYMENT_TIMEOUT_MIN` (default `15` min), atomically cancels them (`status = 'cancelled'`), sets `payments.expiredAt`, releases reserved stock, writes `order_events`. | **Yes** — conditional `UPDATE ... WHERE status = 'placed' AND payment_status = 'pending'` |
| **`notificationWorkerJob`** | `NOTIFICATION_WORKER_INTERVAL_MS` | `15000` (15s) | Claims up to 20 due `outbound_messages` rows using PostgreSQL **`FOR UPDATE SKIP LOCKED`**, sends via `HybridNotificationSender` (email → Resend, SMS → TextBee/DLT). On error: exponential backoff **`30s → 2m → 8m → 32m → dead_letter`** at `maxAttempts = 5` + Sentry capture. | **Yes** — `FOR UPDATE SKIP LOCKED` guarantees two replicas never claim the same row |

> **Scaling note:** If you later want separate API and worker containers, just move the two `start*Job()` calls out of `src/server.ts` into a dedicated worker entrypoint file — zero repository/service changes needed.

---

## 9. Security Design (What Protects This API)

- **Input validation:** Every body, query param, route param, and webhook payload is strictly validated with **Zod 4** (`strip` mode drops extra tampered fields).
- **Auth & RBAC:** bcrypt (12 rounds), CSPRNG 6-digit OTPs HMAC-hashed in DB, opaque SHA-256 hashed refresh tokens with reuse detection, `httpOnly` + `Secure` cookies + double-submit `X-CSRF-Token` for web, live DB `active` check in `authMiddleware`, hard `admin`-only guards on refunds & staff management.
- **IDOR protection:** Customer queries always scope by `userId` and return `404` on mismatch. Exchange checks `orderItemId` belongs to `orderId` and `requestedVariant.productId === originalVariant.productId`.
- **Upload & PDF safety:** SVG blocked, MIME allowlisted, UUID filenames, path-traversal regex on proxy, `nosniff`, `cross-origin`, PDF control chars stripped, `Content-Disposition` filename sanitized.
- **Payment & money safety:** Server-only pricing, integer paise, required `Idempotency-Key`, raw-body timing-safe HMAC (`safeEqualHex`), webhook dedupe ledger, amount mismatch check, atomic conditional SQL on stock reservation & refunds.
- **Observability redaction:** Pino `REDACT_PATHS` and Sentry `beforeSend` strip/censor `authorization`, `cookie`, `set-cookie`, `x-api-key`, `x-razorpay-signature`, `password`, `passwordHash`, `token`, `accessToken`, `refreshToken`, `code`, `otp`, `secret`, `webhookSecret`, `apiKey`, `signature`. Phones & emails are masked (`maskPhone`/`maskEmail`).
- **Headers & abuse controls:** `helmet()`, strict `CORS_ORIGINS` allowlist (rejects `*` in prod), `1mb` JSON cap (`256kb` webhook raw cap), global + per-route rate limiters (`otpRequest` 5/hr, `login` 10/15m, `uploads` 30/min, `checkout` 20/min, `verify` 20/min, `refund` 10/min, `webhook` 120/min).
- **Fail-closed dev adapters:** `DevStorageProvider`, `DevPaymentProvider`, `DevOtpSender`, `DevEmailSender`, and `DevNotificationSender` all **throw loudly in `NODE_ENV=production`** if real vendor credentials are missing.

---

## 10. External Services: Current Dev Setup vs Production

Every vendor sits behind a small interface wired in **one file (`src/server.ts`)**:

| Service | Dev / Test (Live-Verified) | Interface & Adapter | Production Change Required |
| :--- | :--- | :--- | :--- |
| **PostgreSQL** | Neon DB (non-pooled, `sslmode=require`) | Prisma (`prisma/schema.prisma`) | Use prod DB with daily backups + PITR; run `prisma:migrate:deploy` |
| **Object Storage** | **Private** Backblaze B2 (₹0 free tier) + `/api/v1/uploads/files/*` proxy | `StorageProvider` (`src/services/storageProvider.ts`) | Either set `STORAGE_PUBLIC_BASE_URL=https://<api-domain>/api/v1/uploads/files` (and tighten B2 CORS), **or** plug in public R2 / AWS S3 creds (zero code change) |
| **Payments** | Razorpay Test Mode (`rzp_test_...`) | `PaymentGatewayProvider` (`src/services/paymentGateway.ts`) | Switch to `rzp_live_...`, fresh `RAZORPAY_WEBHOOK_SECRET`, register `https://<api-domain>/api/v1/payments/webhook` in Razorpay Live Dashboard |
| **Email** | Resend (`onboarding@resend.dev` sandbox) | `EmailSender` (`src/services/resendEmailSender.ts`) | Verify domain in Resend + set `EMAIL_FROM="Vardhman School Uniforms <orders@yourdomain.com>"` |
| **SMS** | TextBee (`textbee.dev` Android test gateway) | `OtpSender` + `NotificationMessageSender` (`src/services/textBeeSmsSender.ts`) | **Swap for TRAI DLT-registered Indian SMS provider** (MSG91 / 2Factor / Fast2SMS) with approved templates |
| **Error Tracking** | Optional (blank in dev) | `src/instrument.ts` | Set `SENTRY_DSN` + configure 5xx / webhook alerts |
| **Cache Refresh** | Optional no-op | `CacheRevalidator` (`src/services/cacheRevalidator.ts`) | Set `STOREFRONT_REVALIDATE_URL` + `STOREFRONT_REVALIDATE_SECRET` |

See [README.md](./README.md#how-to-swap-any-external-service) for the exact step-by-step code swap recipe for each vendor.

---

## 11. Complete Environment Variable Reference (`.env`)

Share real values through a password manager or host secret dashboard — **never commit `.env` or paste secrets in chat**.

| Key | Req? | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | Yes | `development` | `development` \| `test` \| `production` |
| `PORT` | No | `4000` | HTTP server port |
| `LOG_LEVEL` | No | `info` | Pino log level |
| `TRUST_PROXY` | **Prod Yes** | `0` | Set `1` behind Render / Railway / Nginx / Cloudflare |
| `DATABASE_URL` | **Yes** | — | PostgreSQL URL (`sslmode=require` in prod) |
| `CORS_ORIGINS` | **Yes** | — | Comma-separated exact origins (no `*` in prod) |
| `RATE_LIMIT_WINDOW_MS` | No | `60000` | Global rate limit window (ms) |
| `RATE_LIMIT_MAX` | No | `120` | Global max requests per window |
| `SENTRY_DSN` | Prod Rec. | `""` | Sentry DSN |
| `JWT_ACCESS_SECRET` | **Yes** | — | Min 32 chars, distinct |
| `JWT_REFRESH_SECRET` | **Yes** | — | Min 32 chars, distinct |
| `OTP_HASH_SECRET` | **Yes** | — | Min 32 chars, distinct |
| `ACCESS_TOKEN_TTL_MIN` | No | `15` | Access JWT lifetime |
| `REFRESH_TOKEN_TTL_DAYS` | No | `30` | Refresh session lifetime |
| `OTP_TTL_MIN` | No | `5` | OTP expiry |
| `PASSWORD_RESET_TTL_MIN` | No | `30` | Reset/invite token expiry |
| `WEB_APP_URL` | Rec. | 1st `CORS_ORIGINS` | Base URL for staff password reset/invite links |
| `SEED_ADMIN_NAME` | Seed | `""` | First admin name (`npm run prisma:seed`) |
| `SEED_ADMIN_EMAIL` | Seed | `""` | First admin email |
| `SEED_ADMIN_PASSWORD` | Seed | `""` | Strong password (**change after first login; never reuse dev password**) |
| `STORAGE_BUCKET` | **Prod Yes** | `""` | Bucket name |
| `STORAGE_ACCESS_KEY` | **Prod Yes** | `""` | S3/R2/B2 key ID |
| `STORAGE_SECRET_KEY` | **Prod Yes** | `""` | S3/R2/B2 secret key |
| `STORAGE_REGION` | Prod | `auto` | `ap-south-1` (AWS), `eu-central-003` (B2), `auto` (R2) |
| `STORAGE_ENDPOINT` | R2/B2 | `""` | Blank for AWS S3 |
| `STORAGE_PUBLIC_BASE_URL` | **Prod Yes** | `""` | Public CDN URL or `https://<api-domain>/api/v1/uploads/files` |
| `STOREFRONT_REVALIDATE_URL` | Optional | `""` | Next.js cache-refresh URL |
| `STOREFRONT_REVALIDATE_SECRET` | Optional | `""` | Shared secret |
| `RAZORPAY_KEY_ID` | **Prod Yes** | `""` | `rzp_test_...` / `rzp_live_...` |
| `RAZORPAY_KEY_SECRET` | **Prod Yes** | `""` | Razorpay secret |
| `RAZORPAY_WEBHOOK_SECRET` | **Prod Yes** | `""` | Must match Razorpay Dashboard secret |
| `PAYMENT_TIMEOUT_MIN` | No | `15` | Unpaid online order expiry (min) |
| `PAYMENT_TIMEOUT_INTERVAL_MS` | No | `60000` | Timeout sweep cadence (ms) |
| `SELLER_NAME` | No | `Vardhman School Uniforms` | PDF invoice header |
| `SELLER_ADDRESS` | Optional | `""` | PDF invoice address |
| `SELLER_GSTIN` | Optional | `""` | PDF invoice GSTIN (blank until client confirms) |
| `SMS_API_KEY` | **Prod Yes** | `""` | TextBee key (dev) / DLT vendor key (prod) |
| `SMS_DEVICE_ID` | Optional | `""` | TextBee optional device ID |
| `EMAIL_API_KEY` | **Prod Yes** | `""` | Resend API key (`re_...`) |
| `EMAIL_FROM` | Prod | `Vardhman School Uniforms <onboarding@resend.dev>` | Verified sender address in prod |
| `NOTIFICATION_WORKER_INTERVAL_MS` | No | `15000` | Outbox poll cadence (ms) |

---

## 12. Frontend Integration Guide (Next.js & Expo Admin App)

### Next.js Customer Website
- Always pass `credentials: 'include'` on `fetch` so `httpOnly` auth cookies are sent and stored.
- For any cookie-authenticated mutation (`POST`/`PUT`/`PATCH`/`DELETE`), read the CSRF cookie (`vsu_csrf`) and send it in the `X-CSRF-Token` header.
- **Checkout flow:**
  1. `POST /api/v1/checkout/quote` → render server totals & stock warnings.
  2. Create a UUID/random `Idempotency-Key` per checkout click (reuse the same key if retrying after a network timeout!).
  3. `POST /api/v1/orders` with `Idempotency-Key` header.
  4. If `paymentMethod !== 'cod'`, open Razorpay Checkout with `res.payment.keyId` and `res.payment.gatewayOrderId`.
  5. On Razorpay success callback, call `POST /api/v1/payments/verify`.
  6. Show order confirmation **only** after `/orders` (COD) or `/payments/verify` (online) returns `2xx`.

### Expo Admin App (`VARDHMAN-ADMIN`)
- Send `Authorization: Bearer <token>` on every authenticated request.
- Persist `refreshToken` in `expo-secure-store`. On `401`, call `POST /api/v1/auth/refresh` once, retry the failed request, or log out if refresh fails.
- **Image upload flow:** `POST /api/v1/admin/uploads/presign` → direct `PUT` binary file to `uploadUrl` with `headers['Content-Type']` → save **`fileUrl`** in product/school/banner payload.
- Remember: list endpoints return **bare arrays**, and total count is in `res.headers.get('X-Total-Count')`.

---

## 13. Separate Frontend Bugs / Tasks Still Pending

*(Documented in `product_scope/4.implementation.md` §4.5 — intentionally left untouched because this work was backend-only.)*

- **Next.js Website:** Fix checkout error handling so failed orders never look successful; replace `data/*.js` sample imports with `/api/v1/*`; add OTP login, account/orders/exchange/invoice, and Razorpay screens; add protected cache-revalidation route.
- **Expo Admin App:** Finish real login/refresh in `src/store/useAuthStore.js` (currently stubbed); flip `EXPO_PUBLIC_USE_MOCK_DATA=false`; keep `size` as a **string** in `src/data/mappers/productMapper.js` (remove `Number(s.size)`) and keep `variantId`; align categories to 7 canonical slugs; fix `app/products/new.jsx` (`Number(params.editId)` UUID bug); fix `app/schools/new.jsx` (`isVisibleInApp` vs `showInCustomerApp` + include uploaded `logoUrl`); switch repo updates from `PUT` to `PATCH`; expand `orderMapper.js` for the full lifecycle; build Orders, Exchanges, and Staff screens.

---

## 14. Running Locally & Understanding Tests

```bash
cd backend
npm install
copy .env.example .env       # Fill DATABASE_URL, CORS_ORIGINS, 3 distinct random secrets
npm run prisma:generate
npm run prisma:migrate
npm run prisma:seed
npm run dev                  # Starts on http://localhost:4000
```

Run checks before every commit/PR:
```bash
npm run typecheck            # Must exit 0
npm test                     # 33 test files, 102 tests (all fast, no DB/network needed)
npm run build                # prisma generate + tsc -> dist/
```

- **Unit tests (`src/tests/unit/`):** Test one service or helper in isolation with mocked `*Store` interfaces and mocked `globalThis.fetch`.
- **Integration tests (`src/tests/integration/`):** Boot the real Express `createApp(...)` with `supertest` and verify HTTP status codes, RBAC (`401`/`403`), IDOR (`404`), Zod errors (`400`), CSRF, raw-body webhook bytes, PDF headers, bare arrays, and `X-Total-Count`.

---

## 15. How to Add a New Feature Safely (Intern Recipe)

Follow this exact checklist so every new module matches the rest of the repo:

1. **Schema:** Edit `prisma/schema.prisma` (use UUID PKs, snake_case `@map(...)`, integer paise for money, string sizes, proper indexes).
2. **Migration:** Run `npx prisma migrate dev --name <feature> --create-only`, append any PostgreSQL `CHECK` constraints or sequences to `migration.sql`, run `npx prisma migrate deploy && npm run prisma:generate`.
3. **Validator:** Add `src/validators/<feature>.schema.ts` with strict Zod 4 schemas (no unbounded strings/arrays).
4. **Repository:** Add `src/repositories/<Feature>Repository.ts` exporting a `<Feature>Store` interface + Prisma class (use `$transaction` for multi-write operations).
5. **Service:** Add `src/services/<feature>Service.ts` taking `<Feature>Store` via constructor (no Express/Prisma imports!). Throw `AppError` with standard codes. Wire `AuditLogger` / `EventNotifier` if sensitive.
6. **Controller:** Add `src/controllers/<Feature>Controller.ts` extending `BaseController` (use `handleSuccess` / `handleList` / `handleError`).
7. **Routes:** Add `src/routes/<feature>Routes.ts` with `authMiddleware`, `requireRole(...)`, `validateMiddleware(...)`, and `asyncErrorWrapper(...)`. **Always mount static paths (`/recent`, `/recommended`, `/mark-all-read`) BEFORE `/:id`!**
8. **Wire:** Instantiate and pass into `createApp` inside `src/server.ts` and mount in `src/routes/index.ts`.
9. **Tests:** Write both `src/tests/unit/<feature>Service.test.ts` and `src/tests/integration/<feature>.test.ts` (cover `401`, `403`, `404` IDOR, `400` validation, and happy path).
10. **Docs & checks:** Update `backend/openapi.yaml`, run `npm run typecheck`, `npm run build`, and `npm test`.

---

## 16. Production Deployment, Backups & Dependency Audit

### Build & Start Sequence
```bash
cd backend
npm ci
npm run build
npm run prisma:migrate:deploy
npm run prisma:seed            # Safe to run on first deploy (and idempotent afterward)
npm start
```

### Backups & Quarterly Restore Drill
- Enable **automated daily snapshots + Point-in-Time Recovery (PITR)** on your production Postgres host.
- Once per quarter, restore a snapshot to a temporary DB, point a staging container at it, check `GET /api/v1/health`, and verify row counts on `orders`, `payments`, `stock_movements`, and `audit_logs`.

### Dependency Audit (`npm audit`) Triage
- **Production runtime (`npm audit --omit=dev`):** **0 critical, 0 moderate**, 4 high transitive advisories solely inside Prisma CLI (`prisma` → `@prisma/config` → `deepmerge-ts` / `effect`).
- **Dev-only (`vitest`, `@vitest/mocker`, `tinypool`):** 2 critical + 1 moderate, **not shipped** to production (`npm start`).
- **Do NOT run `npm audit fix --force`:** it jumps to `prisma@8.0.1` and breaks Prisma 6 compatibility. Upgrade deliberately during planned maintenance.

---

## 17. Troubleshooting & Debugging Playbook

| Symptom | Likely Cause | Fix |
| :--- | :--- | :--- |
| Server crashes on boot: `Invalid environment configuration` | Missing/invalid env var or duplicate JWT/OTP secrets | Check error message from `unifiedConfig.ts`; ensure 3 distinct 32+ char secrets |
| `403 FORBIDDEN` `"Invalid or missing CSRF token"` (web) | Web app sent cookie mutation without `X-CSRF-Token` | Read CSRF cookie and send it in `X-CSRF-Token` header on `POST`/`PUT`/`PATCH`/`DELETE` |
| `401 UNAUTHENTICATED` right after staff edit | Staff account was disabled or role changed | Expected! Session revocation works immediately |
| `400 PAYMENT_VERIFICATION_FAILED` on webhook | Wrong `RAZORPAY_WEBHOOK_SECRET`, or reverse proxy modified raw body | Confirm secret matches Razorpay Dashboard; ensure `express.raw()` runs before `express.json()` |
| `409 OUT_OF_STOCK` on order | `stock - reserved < qty` (another buyer holds units) | Check `product_variants.stock` and `reserved`, or wait for 15-min timeout release |
| `409 INVALID_STATUS_TRANSITION` | Skipped step or tried moving backwards (e.g., `delivered → packed`) | Follow `placed → packed → shipped → out-for-delivery → delivered` |
| `422 COUPON_INVALID` | Expired, inactive, below `minOrder`, or usage limit reached | Check `coupons` dates/limits and `coupon_redemptions` |
| `429 RATE_LIMITED` behind Render/Nginx | `TRUST_PROXY` is still `0`, so all users share the proxy IP | Set **`TRUST_PROXY=1`** in prod `.env` |
| Resend returns `403` `"You can only send testing emails to your own email address"` | Using `onboarding@resend.dev` without verified domain | Verify domain at `resend.com/domains` and update `EMAIL_FROM` |
| TextBee SMS fails / not delivered | Phone app offline or invalid `SMS_API_KEY` | Check TextBee Android app status & heartbeat; swap to DLT vendor for prod |
| Uploaded image returns `401` directly from Backblaze B2 | B2 bucket is private (free tier) | Use returned `fileUrl` pointing to `/api/v1/uploads/files/:folder/:filename` |
| TS error says Prisma model/field does not exist | Ran `migrate deploy` without regenerating Prisma client | Run `npm run prisma:generate` |
| `GET /admin/orders/recent` returns `400 Invalid order ID` | Route ordering bug (`/:id` mounted before `/recent`) | Keep static routes mounted before `/:id` |

---

## 18. Open Client Business Decisions

Confirm these with the client before seeding live catalog data or going live:
- [ ] Real schools, products, sizes, colors, and prices for initial seed
- [ ] Delivery service areas, delivery fee, free-delivery threshold, and ETAs
- [ ] Whether doorstep trial with Cash on Delivery is offered
- [ ] Final cancellation, exchange window (`settings.exchangeDays`), and refund policies *(pre-ship cancel currently flags `needsManualRefund = true` for admin review)*
- [ ] GST details, HSN codes, and tax rates for PDF invoices (`SELLER_GSTIN` / `SELLER_ADDRESS`)
- [ ] Whether stock is shared with the physical retail shop
- [ ] Whether to enable/seed `WELCOME10` coupon
- [ ] Daily revenue target (`settings.dailyRevenueTarget`) for dashboard `targetPercent`
- [ ] Final staff/admin user roster and role assignments

---

## 19. Day-1 Post-Deploy Smoke Test Checklist

Replace `<API>` with your deployed URL (`https://<your-api-domain>`):

```bash
# 1. Health (expect 200 {"status":"ok","db":"up",...})
curl -i <API>/api/v1/health

# 2. Public categories (expect 200 bare array of 7 canonical slugs)
curl -i <API>/api/v1/categories

# 3. Admin route protection (expect 401 UNAUTHENTICATED)
curl -i <API>/api/v1/admin/dashboard/summary

# 4. Webhook signature protection (expect 400 PAYMENT_VERIFICATION_FAILED)
curl -i -X POST <API>/api/v1/payments/webhook -H "Content-Type: application/json" -d "{}"
```

Then confirm end-to-end:
- [ ] Admin logs in (`POST /api/v1/auth/login`), `/auth/me` and `/admin/dashboard/summary` return `200`
- [ ] Presigned image upload → `PUT` image → browser opens `fileUrl` cleanly
- [ ] Customer OTP login delivers SMS (on production DLT vendor)
- [ ] Razorpay checkout → `/payments/verify` returns `200` + Razorpay Dashboard webhook log shows `200`
- [ ] Password reset / staff invite email arrives from verified `EMAIL_FROM`
- [ ] PDF invoice (`GET /api/v1/orders/:id/invoice`) downloads as valid `application/pdf`
- [ ] Disabling a test staff account immediately invalidates its access & refresh tokens (`401`)
- [ ] Sentry captures a test error (if `SENTRY_DSN` is set)

---

## 20. Expo Admin App Live Wiring & Physical-Phone Verification (Dec 2026)

Full details: [verification/final.md](./verification/final.md) · [01-root-cause-analysis.md](./verification/01-root-cause-analysis.md) · [02-frontend-wiring-guide.md](./verification/02-frontend-wiring-guide.md) · [03-end-to-end-flows.md](./verification/03-end-to-end-flows.md) · [04-verification-results.md](./verification/04-verification-results.md)

### Why Product Listing Previously Failed (Summary of All 12 Fixes)
1. **Demo-only stores:** `useAppStore.js` & `useAuthStore.js` were hardcoded to `src/demo/*` (now dual-mode via `EXPO_PUBLIC_USE_MOCK_DATA`).
2. **Product mapper mismatch:** Sent flat `{ price, mrp, stock, sizes }`, `schoolId: ""`, label categories, numeric `size`, and dropped `variantId` (now emits exact `variants[]`, `classLevels[]`, canonical slug, `schoolId: null`, `inSet`, string `size`).
3. **School mapper mismatch:** Sent `affiliationBoard` / `classes` and dropped `logoUrl` (now sends `board`, `classLevels[]`, `logoUrl`).
4. **Wrong HTTP verb:** `productsRepository.update` & `schoolsRepository.update` called `PUT` instead of **`PATCH`** (`404`).
5. **Missing client capabilities:** Added all missing endpoints, `AUTH_REFRESH_TOKEN_KEY`, single-flight `401` token refresh, `X-Total-Count` extraction (`requestWithMeta` / `getWithMeta`), and presigned upload helper.
6. **Backend dev proxy URL:** Added `src/validators/imageUrl.ts` — strictly **`https://`** in production; permits `http://localhost`, `127.0.0.1`, `10.0.2.2` only when `!isProduction`.
7. **Root `tsconfig.json` `@/*` alias:** Expo auto-generated a bare `tsconfig.json` that overrode `jsconfig.json` and broke `@/components/layout` — fixed by keeping `"@/*": ["./src/*"]` in **both** `tsconfig.json` and `jsconfig.json`.
8. **Android `"File not found"` image upload:** React Native `fetch(fileUri).blob()` uploaded 14 bytes of ASCII `"File not found"` to Backblaze B2 as `image/jpeg`. Installed `expo-file-system` (SDK 58) and switched `uploadImageAsset()` to native `new File(uri).upload(..., UploadType.BINARY_CONTENT)` with JPEG/PNG/WebP magic-byte checks before presigning.
9. **School logo & thumb rendering:** Rendered `school.logoUrl` (with fallback icon) in `SchoolRow.jsx` and `PartnerSchoolsCard.jsx`; reset `hasError` on `uri` change in `ProductThumb.jsx`.
10. **Live-mode UI cleanup:** Switched `DEMO` chips to green `LIVE`, hid `Reset Demo Data` in live mode, removed hardcoded demo credentials from `login.jsx`, and cleaned live labels/alerts.
11. **Orders/Exchanges refetch loops:** Removed `allOrders` / `allExchanges` from `useEffect` deps when `!USE_MOCK_DATA`.
12. **`IN SET` & `Keep as draft` toggles:** Added `inSet` and `sizes[].color` to `AdminProductDto` (`src/services/productFormatters.ts`), fixed `StickyActionBar` right button (`handleSave(null)` instead of `handleSave(false)`), and made `Toggle.jsx` rows tappable.

### Additional Troubleshooting Entries (From Live Phone Testing)
| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| `Unable to resolve "@/components/layout"` on `expo start` | Bare root `tsconfig.json` overrides `jsconfig.json` | Keep `"baseUrl": "."`, `"paths": { "@/*": ["./src/*"] }`, `"exclude": ["node_modules", "backend", "dist"]` in `tsconfig.json` and restart with `npx expo start -c` |
| Uploaded image is 14 bytes (`"File not found"`) / fails to decode | React Native `fetch("file://").blob()` bug on Android | Use `expo-file-system` `new File(uri).upload(..., UploadType.BINARY_CONTENT)` (already implemented in `src/services/api/client.js`) |
| `IN SET` toggle resets to OFF after saving & reopening | `AdminProductDto` omitted `inSet` | Fixed — `inSet` and `sizes[].color` are now returned by `/api/v1/admin/products` |
| `Keep as draft` toggle ignored on Save | Bottom bar passed `draftOverride=false` | Fixed — right button calls `handleSave(null)` to respect the toggle |
| `prisma generate` fails with `EPERM` on `query_engine-windows.dll.node` | Running `npm run dev` locks the DLL on Windows | Stop `npm run dev` before running `prisma generate` (use `npx tsc` for compile-only checks while dev server is running) |
| `backend/` `tsc --noEmit` fails with `Cannot find type definition file for 'react'` | Parent Expo `node_modules/@types` leaked into backend | Fixed via `"typeRoots": ["./node_modules/@types"]` in `backend/tsconfig.json` |

### Note for Frontend Team Using This Handbook
- The backend **and** Expo Admin App wiring are verified end-to-end (Android emulator & physical phone).
- For the separate **Next.js customer website**, follow the public APIs in [openapi.yaml](./openapi.yaml) (`GET /schools`, `GET /schools/:slug`, `GET /products`, `GET /products/:id`, `GET /categories`, `GET /banners`, `GET /bundles`, `GET /settings`) — every product published (`draft: false`) from the Admin App appears immediately.
- For **physical-phone dev testing**, use `cloudflared tunnel --url http://localhost:4000`, set `STORAGE_PUBLIC_BASE_URL=https://<tunnel>/api/v1/uploads/files` temporarily in `backend/.env`, and pass `EXPO_PUBLIC_USE_MOCK_DATA=false` + `EXPO_PUBLIC_API_BASE_URL=https://<tunnel>` to `npx expo start -c`. Remember to revert `STORAGE_PUBLIC_BASE_URL` when done.
