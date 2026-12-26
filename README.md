# Vardhman School Uniforms — Backend API

REST API powering both the **Customer Website (Next.js)** and **Admin App (Expo React Native — `VARDHMAN-ADMIN`)**.

- **API prefix:** `/api/v1`
- **API contract:** [openapi.yaml](./openapi.yaml) (OpenAPI 3.1.0 — 62 paths / 80 operations)
- **Fullstack verification report:** [verification/final.md](./verification/final.md) *(root causes, Expo wiring, live Neon + B2 + physical-phone results)*
- **Complete engineering handbook:** [HANDOVER.md](./HANDOVER.md)
- **Response style:** Bare JSON objects and arrays (no `{ data }` or `{ items }` wrapper)
- **Pagination:** `?page=1&limit=20` with total count in the `X-Total-Count` response header
- **Errors:** `{ code, message, details }` with `X-Request-Id` on every response
- **Money & sizes:** Integer **paise** in PostgreSQL / **rupees** in API JSON; sizes are always **strings**; admin order responses serialize DB status `placed` as `"new"`.
- **Image URL security:** `src/validators/imageUrl.ts` enforces **`https://` strictly in production**; non-production (`dev`/`test`) also permits `http://localhost`, `http://127.0.0.1`, and `http://10.0.2.2` for the local Backblaze B2 proxy.
- **Admin product DTO fields:** `GET/POST/PATCH /api/v1/admin/products` returns `inSet` (boolean) and `sizes[].color` (string) alongside `variantId`, `size`, and `stock` so Admin edits never overwrite those values.

---

## Architecture

Strict layered architecture across all 14 modules:

```text
Routes → Controllers → Services → Repositories → Prisma / PostgreSQL
```

- `src/instrument.ts` — Sentry initialization (**must stay first import** in `src/server.ts`)
- `src/config/unifiedConfig.ts` — single Zod-validated config loader (`process.env` read **only** here)
- `src/app.ts` — Helmet, strict CORS (`X-Total-Count`, `X-Request-Id`), global rate limit, `express.raw()` strictly on `/api/v1/payments/webhook` **before** `express.json()`, cookie parser, CSRF check
- `src/jobs/paymentTimeoutJob.ts` — sweeps unpaid online orders after `PAYMENT_TIMEOUT_MIN` (default 15 min) and releases reserved stock
- `src/jobs/notificationWorkerJob.ts` — drains `outbound_messages` outbox via `FOR UPDATE SKIP LOCKED` with exponential backoff (`30s → 2m → 8m → 32m → dead_letter`)

### Implemented Modules (14 / 14)

| # | Module | Key Routes |
| :--- | :--- | :--- |
| 1 | Base & Health | `GET /health` |
| 2 | Auth & RBAC | `/auth/otp/*`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/me`, `/auth/password/*` |
| 3 | Uploads | `POST /admin/uploads/presign`, `GET /uploads/files/:folder/:filename` |
| 4 | Schools | `/schools`, `/schools/:slug`, `/admin/schools*` |
| 5 | Catalog | `/categories`, `/products`, `/products/recommended`, `/products/:id`, `/admin/categories*`, `/admin/products*` |
| 6 | Inventory | `POST /admin/variants/:id/stock-adjustments`, `GET /admin/inventory/low-stock` |
| 7 | Customer Data | `/user/profile`, `/user/addresses*`, `/user/cart`, `/user/wishlist` |
| 8 | Content | `/banners`, `/bundles`, `/settings`, `/admin/coupons*`, `/admin/bundles*`, `/admin/banners*`, `/admin/settings` |
| 9 | Orders | `POST /checkout/quote`, `/orders*`, `/admin/orders/recent`, `/admin/orders*` |
| 10 | Payments | `POST /payments/verify`, `POST /payments/webhook` (raw-body HMAC-SHA256) |
| 11 | After-Sale | `/orders/:id/cancel`, `/orders/:id/exchange`, `/orders/:id/invoice` (`pdfkit`), `/admin/exchanges*`, `POST /admin/orders/:id/refund` (**admin only**) |
| 12 | Notifications | `GET /admin/notifications`, `/admin/notifications/mark-all-read`, `/admin/notifications/:id/read` + outbox worker |
| 13 | Dashboard | `GET /admin/dashboard/summary` (IST `Asia/Kolkata`, paid + COD only, excludes `cancelled`) |
| 14 | Staff & Audit | `GET/POST/PATCH /admin/staff` (**admin only**, session revocation on disable) + immutable `audit_logs` |

---

## Local Setup

- **Node.js:** `>= 22.13.0`
- **PostgreSQL:** any Postgres URL (`DATABASE_URL`)

```bash
cd backend
npm install
copy .env.example .env          # On macOS/Linux: cp .env.example .env
# Fill DATABASE_URL, CORS_ORIGINS, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, OTP_HASH_SECRET
npm run prisma:generate
npm run prisma:migrate          # Staging/prod: npm run prisma:migrate:deploy
npm run prisma:seed             # Seeds 7 canonical categories + optional SEED_ADMIN_*
npm run dev                     # Watch mode on :4000
```

Generate 3 distinct random secrets locally:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Scripts

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Start dev server (`tsx watch src/server.ts`) |
| `npm run build` | `prisma generate && tsc` → compiles to `dist/` |
| `npm start` | Run compiled production build (`node dist/server.js`) |
| `npm run typecheck` | TypeScript check (`tsc --noEmit`) |
| `npm test` | Run Vitest unit & HTTP integration tests (**33 files / 102 tests**) |
| `npm run prisma:generate` | Regenerate Prisma Client |
| `npm run prisma:migrate` | Create & apply dev migrations |
| `npm run prisma:migrate:deploy` | Apply committed migrations in staging/prod |
| `npm run prisma:seed` | Run `prisma/seed.ts` |

---

## Root Repo Setup (When Placed Inside the Expo Admin Repo)

This folder has its own `.gitignore` so it works safely as a **standalone backend repository**. If you also keep it inside the root `VARDHMAN-ADMIN` Expo mobile repo, make sure the **root repo** has these 4 files configured:

1. **Root `.easignore`** *(critical before any Expo EAS APK/AAB build — EAS replaces `.gitignore` with `.easignore` during cloud uploads!)*  
   Include all standard Expo ignores **plus**:
   ```gitignore
   backend/
   product_scope/
   .env
   .env.*
   ```
   This guarantees server code, Prisma schemas, and local `.env` files are **never uploaded into mobile builds**.
2. **Root `.gitignore`**  
   Keep `.env`, `.env.*`, `!.env.example`, `node_modules/`, `dist/`, `logs/`, `*.log`, and `coverage/` ignored across both mobile and backend.
3. **Root `jsconfig.json` & `tsconfig.json`**  
   Keep `"@/*": ["./src/*"]` and exclude `backend/` in **both** files! If `tsconfig.json` exists without `paths`, Expo/Metro overrides `jsconfig.json` and fails with `Unable to resolve "@/components/layout"`.
   ```json
   {
     "extends": "expo/tsconfig.base",
     "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["./src/*"] } },
     "exclude": ["node_modules", "backend", "dist"]
   }
   ```
   *(Backend also sets `"typeRoots": ["./node_modules/@types"]` in `backend/tsconfig.json` so React Native types never leak into Node/Express builds.)*
4. **Root `.env` / `.env.example`**  
   Keep **only public `EXPO_PUBLIC_*` variables** at the repo root (`EXPO_PUBLIC_API_BASE_URL`, `EXPO_PUBLIC_USE_MOCK_DATA`). Anything prefixed with `EXPO_PUBLIC_` is bundled into the mobile app — **never** put backend secrets at the root.

---

## Testing With the Expo Admin App (Emulator & Physical Phone)

Full walkthrough and screenshots/results: [verification/final.md](./verification/final.md) · [verification/02-frontend-wiring-guide.md](./verification/02-frontend-wiring-guide.md)

### Android Emulator (No Tunnel Needed)
```powershell
# Terminal 1 — Backend
cd backend
npm run dev

# Terminal 2 — Expo Admin App
cd ..
$env:EXPO_PUBLIC_USE_MOCK_DATA="false"
$env:EXPO_PUBLIC_API_BASE_URL="http://10.0.2.2:4000"
npx expo start --android -c
```

### Physical Android Phone (Expo Go + Free Cloudflare Quick Tunnel)
`localhost` and raw `http://192.168.x.x` image URLs are blocked by the backend validator — use a free HTTPS tunnel:
```powershell
# Terminal 1 — Tunnel (no account required)
cloudflared tunnel --url http://localhost:4000
# Copy the https://<random>.trycloudflare.com URL

# Temporarily update ONLY this line in backend/.env:
# STORAGE_PUBLIC_BASE_URL=https://<random>.trycloudflare.com/api/v1/uploads/files

# Terminal 2 — Backend
cd backend
npm run dev

# Terminal 3 — Expo Go
cd ..
$env:EXPO_PUBLIC_USE_MOCK_DATA="false"
$env:EXPO_PUBLIC_API_BASE_URL="https://<random>.trycloudflare.com"
npx expo start -c
```
> **Cleanup:** Press `Ctrl + C` in all 3 terminals, revert `STORAGE_PUBLIC_BASE_URL` back to `http://localhost:4000/api/v1/uploads/files`, and delete any temporary test schools/products from the app.
> **Image upload note:** The Admin App uses `expo-file-system` (`new File(uri).upload(..., UploadType.BINARY_CONTENT)`) with JPEG/PNG/WebP magic-byte validation on Android/iOS instead of `fetch(fileUri).blob()` (which uploads a 14-byte `"File not found"` payload on Android).

---

## Production Deployment Checklist

1. **Runtime & proxy:**
   - Set `NODE_ENV=production`
   - Set **`TRUST_PROXY=1`** when hosted behind Render, Railway, Fly.io, Nginx, or Cloudflare so rate limits see real client IPs
   - Set `CORS_ORIGINS` to exact HTTPS storefront/admin origins (no `*` — server refuses to boot with `*` in prod)
2. **Fresh secrets:**
   - Generate **new** values for `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `OTP_HASH_SECRET`, and `RAZORPAY_WEBHOOK_SECRET`
   - Change `SEED_ADMIN_PASSWORD` from any dev password
3. **Build & migrate:**
   ```bash
   npm ci
   npm run build
   npm run prisma:migrate:deploy
   npm start
   ```
4. **Razorpay webhook setup:**
   - Add webhook URL in Razorpay Dashboard:
     `https://<your-api-domain>/api/v1/payments/webhook`
   - Set the exact same secret as `RAZORPAY_WEBHOOK_SECRET`
   - Subscribe to these **4 events**: `payment.captured`, `order.paid`, `payment.failed`, `refund.processed`
5. **Storefront / Expo integration:**
   - Share `openapi.yaml` with frontend devs
   - Set `STORAGE_PUBLIC_BASE_URL` (see storage swap table below)
   - Set `STOREFRONT_REVALIDATE_URL` and `STOREFRONT_REVALIDATE_SECRET` once Next.js adds the cache-refresh route
   - Complete the separate client-side fixes tracked in `product_scope/4.implementation.md` §4.5
6. **Health probe:** point load balancer / uptime monitor to `GET /api/v1/health` (`200` when DB is up, `503` when down).

---

## How to Swap Any External Service

Every third-party service sits behind a small TypeScript interface injected in **`src/server.ts`**. You never need to rewrite controllers, routes, or database code when changing vendors.

### Quick Reference Table

| Service | Current Setup | Interface | Adapter File(s) | `.env` Keys |
| :--- | :--- | :--- | :--- | :--- |
| **Database** | Neon PostgreSQL | Prisma datasource | `prisma/schema.prisma` | `DATABASE_URL` |
| **Object Storage** | Private Backblaze B2 + backend proxy | `StorageProvider` | `src/services/storageProvider.ts` | `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, `STORAGE_REGION`, `STORAGE_ENDPOINT`, `STORAGE_PUBLIC_BASE_URL` |
| **Payments** | Razorpay (native `fetch` + `crypto`) | `PaymentGatewayProvider` | `src/services/paymentGateway.ts` | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` |
| **Email** | Resend (test sender `onboarding@resend.dev`) | `EmailSender` + `NotificationMessageSender` | `src/services/resendEmailSender.ts`, `src/services/senders.ts` | `EMAIL_API_KEY`, `EMAIL_FROM` |
| **SMS (OTP + Order Alerts)** | TextBee (testing gateway) | `OtpSender` + `NotificationMessageSender` | `src/services/textBeeSmsSender.ts`, `src/services/senders.ts` | `SMS_API_KEY`, `SMS_DEVICE_ID` |
| **Error Tracking** | Sentry | — | `src/instrument.ts` | `SENTRY_DSN` |
| **Storefront Cache** | Optional HTTP webhook | `CacheRevalidator` | `src/services/cacheRevalidator.ts` | `STOREFRONT_REVALIDATE_URL`, `STOREFRONT_REVALIDATE_SECRET` |

### Step-by-Step Guide per Service

#### 1. Database (Neon → AWS RDS / Supabase / Railway / self-hosted Postgres)
- **No code changes.** Update `DATABASE_URL` in `.env` (keep `sslmode=require` in production).
- Run `npm run prisma:migrate:deploy` to create all tables, `order_number_seq`, and PostgreSQL `CHECK` constraints on the new DB.
- If using a pooled connection (e.g., PgBouncer / Neon `-pooler`) and migrations fail, temporarily pass the **non-pooled** host URL while running `prisma:migrate:deploy`.

#### 2. Object Storage (Private Backblaze B2 → Cloudflare R2 / AWS S3 / Public B2)
- **No code changes for any S3-compatible provider** (`S3StorageProvider` uses `@aws-sdk/client-s3`).
- **AWS S3:**
  - Leave `STORAGE_ENDPOINT=` blank
  - Set `STORAGE_REGION` (e.g., `ap-south-1`)
  - Set `STORAGE_PUBLIC_BASE_URL=https://<bucket>.s3.<region>.amazonaws.com` (or CloudFront URL)
- **Cloudflare R2:**
  - Set `STORAGE_REGION=auto`
  - Set `STORAGE_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`
  - Set `STORAGE_PUBLIC_BASE_URL=https://<your-r2-public-domain>`
- **Backblaze B2 (private free tier):**
  - Keep `STORAGE_ENDPOINT=https://s3.<region>.backblazeb2.com`
  - Set `STORAGE_PUBLIC_BASE_URL=https://<your-api-domain>/api/v1/uploads/files` (served safely by `GET /api/v1/uploads/files/:folder/:filename`)
  - Configure bucket CORS for `PUT` from your frontend origins (tighten from wildcard to exact HTTPS origins in production).
- **Non-S3 provider** (e.g., Cloudinary / GCS): add a new class implementing `StorageProvider` (`createPresignedUpload`, `deleteObject`, optional `getObject`) and swap it in `src/server.ts`.

#### 3. Email (Resend → Verified Domain, or SES / Brevo / Postmark / SendGrid)
- **Just moving Resend to production (no code change):**
  1. Verify your domain in Resend Dashboard.
  2. Set `EMAIL_FROM="Vardhman School Uniforms <orders@yourdomain.com>"`.
  *(Without a verified domain, `onboarding@resend.dev` can only send to the Resend account owner's email.)*
- **Switching from Resend to another provider (e.g., Brevo / SES / Postmark / SendGrid):**
  1. Create a new file (e.g., `src/services/brevoEmailSender.ts`) implementing:
     - `EmailSender` (`sendPasswordReset(email, resetUrl)`) from `src/services/senders.ts`
     - `sendOutboundOrderEmail(input)` (or `NotificationMessageSender`) from `src/services/notificationSender.ts`
     - Keep `escapeHtml()` on user-provided fields, `AbortSignal.timeout(10_000)`, and masked email logging (`maskEmail()`).
     - **Throw an `Error` on non-2xx responses** so the outbox worker's retry/dead-letter logic runs automatically.
  2. Add any new env keys (e.g., `EMAIL_FROM`, region/host) to `src/config/unifiedConfig.ts` and `.env.example`.
  3. Swap `ResendEmailSender` for your new class in `src/server.ts` (one place!).
  4. Add a unit test mirroring `src/tests/unit/resendEmailSender.test.ts` (mock `globalThis.fetch`).

#### 4. SMS (TextBee → DLT-Registered Indian Provider: MSG91 / 2Factor / Fast2SMS)
> **Important:** TextBee is for **pipeline testing only**. For real Indian production traffic, switch to a **TRAI DLT-registered** provider with approved OTP and order-update templates.

1. Create a new file (e.g., `src/services/msg91SmsSender.ts`) implementing **both**:
   - `OtpSender` (`sendOtp(phone, code)`) from `src/services/senders.ts`
   - `NotificationMessageSender` (`send(input)`) from `src/services/notificationSender.ts`
   - Use `maskPhone()` in logs — **never log raw OTP codes or API keys**!
   - Throw on non-2xx responses so the outbox worker retries with exponential backoff.
2. Add vendor-specific keys (e.g., `SMS_SENDER_ID`, `SMS_OTP_TEMPLATE_ID`) to `src/config/unifiedConfig.ts` and `.env.example`.
3. Swap `TextBeeSmsSender` for your new class in `src/server.ts`.
4. Add a unit test mirroring `src/tests/unit/textBeeSmsSender.test.ts`.
5. Run a live OTP test (`POST /api/v1/auth/otp/request`) to confirm real handset delivery.

#### 5. Payments (Razorpay Test → Live, or another gateway)
- **Razorpay Test → Live (no code change):** replace `rzp_test_...` with `rzp_live_...`, update `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET`, and register the production webhook URL in Razorpay Live Dashboard.
- **Switching away from Razorpay (e.g., Cashfree / PhonePe / Stripe):**
  1. Implement `PaymentGatewayProvider` (`createOrder`, `verifyCheckoutSignature`, `verifyWebhookSignature`, `initiateRefund`) in a new file under `src/services/`.
  2. Update the raw-body webhook route signature header & Zod payload schema in `src/controllers/PaymentController.ts` and `src/validators/payment.schema.ts` (keep `express.raw()` mounted **before** `express.json()` in `src/app.ts`!).
  3. Swap the provider instance in `src/server.ts`.

#### 6. PDF Invoices (Adding GST / HSN Details)
- Once the client confirms GST details, set `SELLER_NAME`, `SELLER_ADDRESS`, and `SELLER_GSTIN` in `.env` (**no code change** for header GSTIN).
- If tax-rate splitting (CGST/SGST/IGST + HSN codes) is required, extend `src/utils/pdfInvoice.ts` and product/order snapshots.

#### 7. Background Workers (Single Server → Multi-Instance / Queue)
- Both `paymentTimeoutJob` and `notificationWorkerJob` already use atomic DB locks (`UPDATE ... WHERE status = ...` and `FOR UPDATE SKIP LOCKED`), so running multiple server replicas is safe out of the box.
- To run workers as a separate process later, simply move the two `start*Job()` calls out of `src/server.ts` into a dedicated worker entrypoint.

---

## Backups, Restore Drill & Dependency Notes

- **Daily backups:** Enable automated daily snapshots + PITR on your production PostgreSQL host (Neon / RDS / Supabase).
- **Quarterly restore drill:** Restore a backup into a temporary staging database, run `GET /api/v1/health`, verify `orders`, `payments`, `stock_movements`, and `audit_logs` row counts match, then drop the temp DB.
- **Dependency audit (`npm audit`):**
  - Production runtime (`npm audit --omit=dev`): **0 critical, 0 moderate**, 4 high transitive warnings inside Prisma CLI (`prisma` → `@prisma/config` → `deepmerge-ts` / `effect`).
  - Dev-only (`vitest` / `@vitest/mocker` / `tinypool`): not shipped to runtime.
  - **Do NOT run `npm audit fix --force`** (it jumps to `prisma@8.0.1` and breaks Prisma 6 compatibility). Review upgrades deliberately when upgrading Prisma/Vitest major versions.
