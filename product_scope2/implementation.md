# Implementation Plan — Partial & New Features

> **Date:** 29 December 2026
> **Follows:** [feature_details.md](./feature_details.md) · [architecture.md](./architecture.md) · `backend-dev-guidelines` · `backend-security-coder`
> **Rule:** Execute phases in order. Every phase ends with `npm run typecheck`, `npm run build`, `npm test`, and targeted live smoke verification before starting the next.

---

## Phase 0 — Quick Wins (Zero Schema Changes, Ship Immediately)

**Goal:** Close both partial gaps from `feature_report.md` right away.

| Task | Files | Verification |
| :--- | :--- | :--- |
| **0.1 Gate online-order notifications to post-payment confirmation** | `backend/src/services/orderService.ts` (call `notifyNewOrder` only when `order.paymentMethod === 'cod'`); `backend/src/services/paymentService.ts` (inject `notifier`, call `notifyNewOrder(order.id)` inside `verifyPayment` & `handleWebhook` after `capturePaymentAtomic` succeeds, wrapped in `Sentry.captureException`) | Unit test: unpaid online order calls `notifyNewOrder` **0 times**; COD calls **1 time**; `/verify` + webhook both arriving still deduplicate to **1 alert** |
| **0.2 Sync `backend/openapi.yaml` additive fields** | `backend/openapi.yaml` (`AdminProduct` adds `inSet`, `sizes[].color`) | YAML check |
| **0.3 Add "View / Share PDF" button in Expo Admin App** | `app/orders/[id].jsx`, `src/data/repositories/ordersRepository.js` (download authenticated PDF via `expo-file-system` `File.downloadFileAsync` with Bearer header → `File.preview()` / share sheet) | Manual phone check: open order PDF with customer name, mobile, full address, all products |

**Client blocker:** None! Can start immediately.

---

## Phase 1 — Service Area (Bathinda Pincodes) & Admin Username Login

**Goal:** Lock orders to Bathinda (`F2`) and switch staff/admin daily login to username + password (`F3`).

### 1A. Bathinda Pincode Allowlist (F2)
- **Migration:** `add_serviceable_pincodes` (`serviceable_pincodes` table + SQL `CHECK` constraint + seed initial Bathinda pincodes in `prisma/seed.ts` **once client confirms Q1 list**).
- **Backend files (strict layers):**
  - `src/validators/pincode.schema.ts`
  - `src/repositories/PincodeRepository.ts`
  - `src/services/pincodeService.ts`
  - `src/controllers/PincodeController.ts` (`extends BaseController`)
  - `src/routes/pincodeRoutes.ts` (`GET /serviceable-pincodes`, `GET/POST/PATCH /admin/serviceable-pincodes`)
  - Inject `PincodeService` into `UserService` (`addAddress`, `updateAddress`) and `OrderService` (`quote`, `createOrder`) → throw `AppError(422, 'PINCODE_NOT_SERVICEABLE', ...)`.
  - Audit admin pincode mutations in `audit_logs`.
- **Tests:**
  - Unit: `pincodeService.test.ts` (rejects `110001`, accepts active Bathinda pincode, blocks disabled pincode on checkout even for pre-saved address).
  - Integration: `pincodes.test.ts` (`403` for `staff` on mutations, `422` at both address save and order creation).

### 1B. Admin Username + Password Only & Admin Reset (F3)
- **Migration:** `add_user_username` (`users.username` unique nullable column + seed default username for existing seeded admin).
- **Backend files:**
  - `src/validators/auth.schema.ts` (`loginSchema` accepting `username`, lowercased regex `^[a-z0-9._-]{3,32}$`).
  - `src/validators/staff.schema.ts` (`createStaffSchema` requiring `username` + optional `email`; `adminResetPasswordSchema` min 10 chars).
  - `src/repositories/AuthRepository.ts`, `src/repositories/StaffRepository.ts` (`findByUsername`, `resetPasswordAndRevokeSessions`).
  - `src/services/authService.ts` (generic `401`, dummy bcrypt timing guard).
  - `src/services/staffService.ts` (`resetStaffPassword` revokes all sessions + logs `STAFF_PASSWORD_RESET` audit **without password**!).
  - `src/routes/staffRoutes.ts` (`POST /admin/staff/:id/reset-password`, admin-only).
- **Expo Admin App files:**
  - `src/store/useAuthStore.js` (`login(username, password)`).
  - `app/login.jsx` (Username input instead of Email).
  - `app/staff/index.jsx` (Username field on add member + admin **"Reset Password"** bottom sheet).
- **Tests:**
  - Unit + integration: wrong username/password/disabled/customer → identical `401`; admin reset revokes active tokens immediately (`401` on next request); staff gets `403` on reset endpoint.

**Client blockers before Phase 1:** Confirm **Q1** (exact Bathinda pincode list) and **Q3** (drop `email` login immediately or keep transitional fallback).

---

## Phase 2 — Customer Checkout Login (Google + Email/Password) (F4)

**Goal:** Guests browse and fill cart freely; sign in at checkout via Google or Email/Password without losing the cart.

- **Dependency:** `npm install google-auth-library` inside `backend/`.
- **Migration:** `add_user_google_sub` (`users.google_sub` unique nullable + `users.email_verified_at`).
- **Config:** Add `ENABLE_PHONE_OTP` and `GOOGLE_CLIENT_ID` to `src/config/unifiedConfig.ts` and `.env.example`.
- **Backend files:**
  - `src/services/googleTokenVerifier.ts` (`GoogleTokenVerifier` interface + `GoogleAuthLibraryVerifier` impl — strictly checks signature, `iss`, `exp`, `email_verified === true`, and `aud`).
  - `src/validators/auth.schema.ts` (`registerCustomerSchema`, `customerLoginSchema`, `googleLoginSchema`).
  - `src/services/authService.ts` (`registerCustomer`, `loginCustomer`, `loginWithGoogle` — **hard-blocks matching `admin`/`staff` emails with `403`**; extends forgot/reset password to `customer`).
  - `src/routes/authRoutes.ts` (`POST /auth/register`, `POST /auth/customer/login`, `POST /auth/google` — all rate-limited!).
  - Gate `/auth/otp/*` on `config.auth.enablePhoneOtp` (`404` when disabled).
- **Next.js Website tasks (frontend team):**
  - Keep guest cart in `localStorage`; on sign-in, call `PUT /api/v1/user/cart` with `{ items, merge: true }` and redirect back to `/checkout`.
  - Add Google Identity Services button (`idToken` → `POST /auth/google`) and Email/Password login/sign-up/reset modals.
  - Ensure checkout address form collects compulsory 10-digit mobile number + Bathinda pincode.
- **Tests:**
  - Unit (mocked `GoogleTokenVerifier`): valid token creates/signs in `customer`, expired/bad audience → `401`, Google email matching `admin` → `403` (zero privilege escalation!), client sending `role: 'admin'` on `/register` is stripped and forced to `'customer'`.
  - Integration: auth rate limits + CSRF protection on web cookies + cart merge flow.

**Client blocker before Phase 2:** Confirm **Q2** (keep or disable phone OTP) and share Google OAuth **Web & Mobile Client IDs**.

---

## Phase 3 — Order Accept / Reject + Delivery Time + Admin Mobile + Auto-Refund (F5)

**Goal:** Enforce the new `placed → accepted/rejected` admin decision flow with atomic stock release, delivery timestamp, contact phone, and refund handling.

- **Migrations (2-step safe Postgres enum update):**
  1. `add_order_status_accept_reject`: `ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'accepted';` and `'rejected';`
  2. `add_order_accept_reject_fields`: add `delivery_date_time`, `admin_contact_phone`, `accepted_at`, `accepted_by_id`, `rejected_at`, `rejected_by_id` to `orders`, and `shop_contact_phone` to `settings`.
- **Config:** Add `AUTO_REFUND_ON_REJECT` to `src/config/unifiedConfig.ts`.
- **Backend files:**
  - `src/validators/order.schema.ts` (`acceptOrderSchema` requiring future `deliveryDateTime`; `rejectOrderSchema` requiring `reason` 3–300 chars).
  - `src/repositories/OrderRepository.ts` (`acceptOrderAtomic`, `rejectOrderAtomic` — conditional `UPDATE ... WHERE status = 'placed'`, releases reserved stock + appends `stock_movements` + `order_events` inside one transaction!).
  - `src/services/orderService.ts` (`acceptOrder`, `rejectOrder`, updated `ALLOWED_ORDER_TRANSITIONS`, triggers refund on paid online reject with safe fallback to `needsManualRefund = true` + Sentry alert, writes `audit_logs`, enqueues customer notifications).
  - `src/services/dashboardService.ts` (exclude `rejected` alongside `cancelled` from revenue; count `placed` in `actionItemsCount`).
  - `src/services/notificationService.ts` (new templates: `order_accepted` with IST date/time + admin phone, `order_rejected` with reason).
  - `src/routes/orderRoutes.ts` (`POST /admin/orders/:id/accept`, `POST /admin/orders/:id/reject`).
- **Expo Admin App files:**
  - `src/constants/index.js` (update `ALLOWED_ORDER_NEXT` & `ORDER_STATUS_LABELS` for `accepted`/`rejected`).
  - `src/data/mappers/orderMapper.js` (map `deliveryDateTime`, `adminContactPhone`, `acceptedAt`, `rejectedAt`).
  - `app/orders/[id].jsx` (add **Accept Order** sheet with Date+Time picker & **Reject Order** sheet with mandatory reason).
- **Tests (mandatory — BFRI = -1!):**
  - **Concurrency race test:** Simultaneous `Accept` + `Reject` on same `placed` order → **1 returns `200`, 1 returns `409`**.
  - **Stock release test:** `Reject` restores exact `reserved` count to `0` and appends `stock_movements`.
  - **Refund safety test:** Paid online reject calls refund once; simulated Razorpay failure sets `needsManualRefund = true` + calls `Sentry.captureException` without rolling back rejection.
  - **Validation test:** Past `deliveryDateTime` or empty `reason` → `400`.

**Client blockers before Phase 3:** Confirm **Q4** (auto-refund vs manual review) and **Q5** (shop contact phone vs accepting admin's phone).

---

## Phase 4 — FCM Mobile & Web Push + Tap-to-Open PDF (F6) & Live SSE Updates (F7)

### 4A. FCM Mobile + Web Push (F6)
- **Dependency:** `npm install firebase-admin` inside `backend/` (plus `expo-notifications` + EAS FCM credentials on mobile, and Firebase Web SDK service worker on Next.js).
- **Migration:** `add_device_tokens` (`device_tokens` table + `ALTER TYPE "OutboundChannel" ADD VALUE IF NOT EXISTS 'push';`).
- **Config:** Add `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` to `src/config/unifiedConfig.ts`.
- **Backend files:**
  - `src/validators/device.schema.ts`, `src/repositories/DeviceRepository.ts`, `src/services/deviceService.ts`, `src/controllers/DeviceController.ts`, `src/routes/deviceRoutes.ts` (`POST/DELETE /devices/push-token`).
  - `src/services/pushSender.ts` (`PushSender` interface + `FirebasePushSender` impl — deactivates stale `UNREGISTERED` tokens, masks tokens in logs, throws on transient failures so outbox retries!).
  - Update `src/services/notificationService.ts` + outbox worker to dispatch `channel: 'push'` for staff (`NEW_ORDER` with `{ orderId, action: 'OPEN_PDF' }`) and customers (`order_accepted`, `order_rejected`, `order_shipped`, `order_out_for_delivery`, `order_delivered` — keeping SMS/email as backup!).
  - Update `StaffService` disable & password-reset flows to deactivate all `device_tokens` for that user.
- **Expo Admin App (requires dev build / EAS — note: Expo Go on newer SDKs limits remote FCM push!):**
  - Register device token on login, unregister on logout.
  - Deep-link notification tap `{ orderId, action: 'OPEN_PDF' }` → `/orders/<orderId>?openPdf=1` (authenticated fetch of PDF!).
- **Tests:** Mocked `PushSender` unit tests (retry on 5xx, deactivate stale token, skip disabled staff, no PII URL in payload).

### 4B. Live Reload-Free Order Updates via SSE (F7)
- **Config:** Add `ORDER_SSE_HEARTBEAT_MS=25000` to `src/config/unifiedConfig.ts`.
- **Backend files:**
  - `src/services/orderEventBus.ts` (`OrderEventBus` interface + `InMemoryOrderEventBus`, ready to swap for `PgNotifyOrderEventBus` on multi-instance scale).
  - `src/controllers/OrderController.ts` (`streamOrder` — `text/event-stream`, `Cache-Control: no-cache`, `Connection: keep-alive`, `X-Accel-Buffering: no`, `25s` heartbeat, cleanup on `req.on('close')`).
  - `src/routes/orderRoutes.ts` (`GET /orders/:id/stream` — uses `httpOnly` session cookie on web, Bearer header on native; **never** JWT in query string!).
  - Publish event inside `OrderService.acceptOrder`, `rejectOrder`, and `updateOrderStatus`.
- **Next.js Website:** Connect `new EventSource('/api/v1/orders/' + id + '/stream', { withCredentials: true })` and merge `order_updated` payloads into UI state (with reconnect backoff + polling fallback).
- **Tests:** Customer A gets `404` on Customer B's stream; accepting an order emits `order_updated` with `deliveryDateTime` + `adminContactPhone` to open subscriber.

**Client blockers before Phase 4:** Firebase project creation + service-account JSON + Expo EAS build setup (for remote FCM on physical devices).

---

## Phase 5 — Final Verification, Rollout & Sign-Off Demo

Execute the exact sign-off demo requested in the PDF complaint:
1. Run `npm run typecheck`, `npm run build`, `npm test` (target: 100% green across new + existing 102 tests), `npm audit --omit=dev`.
2. Run migrations on staging (`prisma migrate deploy && prisma generate`), confirm `/api/v1/health` returns `200`.
3. Live end-to-end demo script:
   - Guest adds uniform to cart → signs in with Google or Email/Password at checkout → cart intact.
   - Non-Bathinda pincode blocked (`422`); valid Bathinda pincode succeeds.
   - Admin logs in with **username + password** only.
   - Place **1 COD order** (FCM rings immediately) and **1 online order** (FCM rings **only after** payment succeeds).
   - Tap push notification on Admin phone → PDF opens showing customer name, mobile, full address, and all products.
   - **Accept** order #1 with delivery date/time → customer page updates live (no reload) showing Accepted + time + admin mobile number.
   - **Reject** order #2 with reason → customer page updates live showing Rejected + reason, reserved stock released, online refund triggered/flagged.
   - Change a product price & image in Admin App → verify immediately visible on the **Next.js customer website**.

---

## Operator Validation Checklist (`backend-dev-guidelines`)

- [ ] Every feature with BFRI ≤ 3 has dedicated unit + HTTP integration + race tests
- [ ] All routes delegate cleanly: `Routes → Controllers → Services → Repositories → Prisma`
- [ ] All controllers extend `BaseController`; all async handlers wrapped with `asyncErrorWrapper`
- [ ] All inputs validated with Zod (`body`, `params`, `query`, webhooks)
- [ ] `process.env` accessed **only** inside `src/config/unifiedConfig.ts`
- [ ] All unexpected errors captured via `Sentry.captureException` (zero swallowed errors, zero `console.log`)
- [ ] Zero passwords, tokens, `idToken`, `FIREBASE_PRIVATE_KEY`, or raw OTPs in logs/audit payloads
- [ ] `backend/openapi.yaml` updated with every new endpoint and status code
- [ ] Rollback plan: migrations are additive-only (no destructive drops); feature flags (`ENABLE_PHONE_OTP`, `AUTO_REFUND_ON_REJECT`) allow instant runtime toggling
