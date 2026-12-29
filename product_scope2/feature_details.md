# Feature Details — Partial & New Features Specification

> **Date:** 29 December 2026
> **Source:** [feature_report.md](./feature_report.md) (cross-checked against `Vardhman feature status and required changes (1).pdf`, `Vardhman_Backend_Work.docx`, and live codebase)
> **Companion docs:** [architecture.md](./architecture.md) · [implementation.md](./implementation.md)

---

## 1. Scope Boundaries

### Already Complete — Excluded From Rework
- **Compulsory Address Fields (`#4`):** Enforced server-side by `addressBodySchema` (`name`, 10-digit Indian `phone`, house/street `line`, `city`, `state`, 6-digit `pincode`) and copied into immutable `orders.addressSnapshot`.
- **Order Invoice PDF Backend (`#5` backend):** `GET /api/v1/orders/:id/invoice` (`pdfkit`) already renders seller info, order metadata, customer name/mobile/full address, every ordered product, and totals. Accessible to owning customer and `staff`/`admin`.
- **Admin Product Editing, Images & Prices (`#10` backend + Expo Admin App):** Fully wired and verified on a physical Android phone (`PATCH`, UUID `editId`, `expo-file-system` binary upload, `variantId`, string sizes, `inSet`/`color`, `Keep as draft`). *(Separate Next.js customer website API wiring remains frontend team work.)*

### In-Scope Partial & New Features (This Spec)

| Feature ID | Feature Name | Origin | Priority |
| :--- | :--- | :--- | :--- |
| **F1** | Post-Payment Online Order Notification Gate + Admin App PDF Viewer | Partial (original gap + UI) | **P0 — Do First** |
| **F2** | Bathinda Pincode Allowlist (Server-Enforced) | New Change Request (`#3`) | **P1** |
| **F3** | Admin App Login via Username + Password Only & Admin Password Reset | New Change Request (`#2`) | **P1** |
| **F4** | Customer Login at Checkout (Google + Email/Password + Sign-Up + Reset) | New Change Request (`#1`) | **P1** |
| **F5** | Order Accept / Reject Workflow + Delivery Date/Time + Admin Mobile + Auto-Refund | New Change Request (`#8`, `#9`) | **P1** |
| **F6** | Real-Time Push Notifications (FCM Mobile + Web Push) + Tap-to-Open PDF | New Change Request (`#6`, `#7`) | **P1** |
| **F7** | Live Reload-Free Order Status Updates (SSE) | New Change Request (`#8.5`) | **P2** |

---

## 2. Detailed Feature Specifications

### F1 — Post-Payment Online Order Notification Gate & Admin App PDF Button *(Partial)*

**Problem Today:**
- `backend/src/services/orderService.ts` (`lines 365–369`) invokes `notifyNewOrder(order.id)` immediately on order creation for **both** COD and **unpaid online orders**. Unpaid/abandoned Razorpay checkouts prematurely alert staff and queue customer `"order_placed"` messages.
- Expo Admin App has no button to open/share `GET /api/v1/orders/:id/invoice`.

**Required Behavior:**
1. **COD orders (`paymentMethod === 'cod'`):**
   - Notify staff (in-app + FCM once F6 ships) and enqueue customer `"order_placed"` SMS/email **immediately** when the order is created.
2. **Online orders (`paymentMethod === 'upi' | 'card'`):**
   - Do **not** notify staff or enqueue customer `"order_placed"` on `POST /orders`.
   - Trigger `notifyNewOrder(order.id)` **once and idempotently** inside `PaymentService` **only after** payment is confirmed via `POST /payments/verify` OR `POST /payments/webhook` (`payment.captured` / `order.paid`).
   - If the online order fails or times out unpaid, staff are **never** notified.
3. **Deduplication:** `createNotificationIfNew` uses `dedupeKey: "new_order:<orderId>"` so concurrent `/verify` + webhook callbacks never produce duplicate alerts or duplicate emails/SMS.
4. **Admin App PDF Button & Notification Tap:**
   - Order Detail screen (`app/orders/[id].jsx`) gets a **"View / Download Order PDF"** button calling `GET /api/v1/orders/:id/invoice` with the bearer JWT and opening the PDF via native viewer/share sheet.
   - Tapping a `NEW_ORDER` in-app alert (`app/(tabs)/notifications.jsx`) navigates straight to `/orders/<orderId>?openPdf=1` (or directly opens the PDF viewer).

**Acceptance Criteria:**
- Abandoned unpaid online order → **0** staff alerts, **0** customer emails/SMS.
- Paid online order (`/verify` + webhook both arriving) → **exactly 1** staff alert and **1** customer confirmation.
- COD order → **1** staff alert immediately on placement.
- Admin/Staff tapping **View PDF** opens a valid A4 PDF showing customer name, mobile, full address, all line items, and totals.

---

### F2 — Bathinda Pincode Allowlist *(New Change Request)*

**User Story:** As the shop owner, I only want orders delivered inside Bathinda so we never accept unserviceable out-of-area orders.

**Required Behavior:**
1. Maintain an approved list of **Bathinda pincodes** in PostgreSQL (`serviceable_pincodes` table — seeded with initial Bathinda pincodes, editable by `admin` without redeploying).
2. Enforce the allowlist **on the server** in **both** places:
   - `POST /api/v1/user/addresses` and `PUT /api/v1/user/addresses/:id`
   - `POST /api/v1/checkout/quote` (returns `serviceable: false` + clear message so UI warns early)
   - `POST /api/v1/orders` (hard reject with `422 PINCODE_NOT_SERVICEABLE`, even if the customer saved the address before a pincode was disabled or bypassed frontend checks!)
3. Provide a **public read endpoint** (`GET /api/v1/serviceable-pincodes`) so the website can show helpful inline feedback while keeping the server as the single source of truth.
4. Provide **admin management endpoints** (`GET/POST/PATCH /api/v1/admin/serviceable-pincodes`) so admins can toggle pincodes on/off or add new areas (audited in `audit_logs`).

**Acceptance Criteria:**
- Non-Bathinda pincode (e.g., `110001`, `160001`) rejected with `422 PINCODE_NOT_SERVICEABLE` at address save **and** at order creation.
- Valid active Bathinda pincode succeeds normally.
- Admin disabling a pincode blocks previously saved addresses with that pincode from placing new orders.

**Client Decision Needed:**
- Confirm **city-only** pincodes vs **entire Bathinda district** pincodes (exact list).

---

### F3 — Admin App Login With Username + Password Only *(New Change Request)*

**User Story:** As a shop staff member or admin, I want to sign in quickly every day using just a short username and password — no Gmail/email required.

**Required Behavior:**
1. Add unique `username` column to `users` (stored lowercased; format: `3–32` chars `[a-z0-9._-]`, optional for customers, **required for new `staff`/`admin`** accounts).
2. Staff/Admin login endpoint `POST /api/v1/auth/login` accepts `{ username, password }` (and during a transitional rollout window, can optionally accept `email` for legacy web sessions until cutover — confirm with client!).
3. Password security:
   - Hashed exclusively with **bcrypt** (already used via `hashPassword()`). Never stored, returned, or logged in plaintext.
   - Generic `401 UNAUTHENTICATED` (`"Invalid username or password"`) on unknown username, wrong password, disabled account, or customer role — prevents username enumeration.
   - Same strict login rate limiting (`authRateLimiters.login`).
4. **Admin-set password reset (no email needed):**
   - `POST /api/v1/admin/staff/:id/reset-password` (**admin-only**, audited in `audit_logs`): lets an admin assign a new temporary password (`min 10 chars`, hashed with bcrypt) for another staff/admin user and **immediately revokes all active sessions** for that target user.
   - Self-service email reset (`/auth/password/forgot`) remains disabled/optional for username-only staff (or only fires if user has an email).
5. **Admin App UI:**
   - Update `app/login.jsx` label & keyboard from Email → Username (`autoCapitalize="none"`, `autoCorrect={false}`).
   - Update `app/staff/index.jsx`: invite/add form takes **Name, Username, Password (initial), Role** (Email becomes optional) + add **"Reset Password"** action for admins.

**Acceptance Criteria:**
- Admin/staff logs in with valid `username` + `password` and receives JWT + rotating refresh token.
- Wrong password / unknown username / disabled user all return identical generic `401`.
- Customer cannot log in via `/auth/login`.
- When Admin A resets Admin/Staff B's password, B's existing sessions immediately fail with `401`, and B can log in with the new password.
- Zero plaintext passwords appear in DB, responses, audit logs, or Sentry.

---

### F4 — Customer Login at Checkout (Google + Email/Password) *(New Change Request)*

**User Story:** As a parent/customer, I want to browse uniforms and build my cart freely without an account, then sign in right at checkout using **Google** or **Email + Password**, keeping my cart intact.

**Required Behavior:**
1. **Guest browsing & cart:**
   - Public catalog (`/products`, `/schools`, `/categories`, `/banners`, `/bundles`, `/settings`) already works without login.
   - Guest cart stays in browser `localStorage` until login, then merges into server cart via `PUT /api/v1/user/cart` with `{ items, merge: true }` (already implemented!).
2. **Choice A — Sign in with Google (`POST /api/v1/auth/google`):**
   - Client obtains a Google **ID token** (`idToken`) via Google Identity Services (Next.js) / Google Sign-In.
   - Backend verifies the `idToken` signature, issuer, expiry, `email_verified === true`, and `aud === GOOGLE_CLIENT_ID` **on the server** using `google-auth-library` (never trusts client-supplied `email` or `googleSub`!).
   - Finds user by `googleSub`, or safely links/creates a `customer` account by verified `email` (never links silently into an `admin`/`staff` account!).
3. **Choice B — Email & Password (Customer):**
   - `POST /api/v1/auth/register` — creates a `customer` account (`name`, `email`, `password` min 10 chars, optional `phone`; bcrypt hash; role hardcoded to `customer` server-side — ignores any client-sent `role`).
   - `POST /api/v1/auth/customer/login` (or unified flag/endpoint — see `architecture.md`!) — authenticates `customer` via `email` + `password` with identical generic `401` and rate limiting.
   - `POST /api/v1/auth/password/forgot` + `POST /api/v1/auth/password/reset` — extended to support `customer` users via Resend email link (always returns generic `200` on unknown email to prevent account enumeration).
4. **Delivery mobile number:** Because Google/email login doesn't guarantee a phone number, the **checkout address form** (already mandatory per `addressBodySchema`) collects the 10-digit Indian delivery mobile number.
5. **Phone OTP fate:** Keep behind a feature flag (`ENABLE_PHONE_OTP=true/false`) until the client explicitly confirms whether to remove phone OTP.

**Acceptance Criteria:**
- Guest adds items to cart → clicks Checkout → signs in with Google or Email/Password → redirected back to checkout with cart merged and intact.
- Fake/expired/wrong-audience Google `idToken` → `401 UNAUTHENTICATED`.
- Google login matching an existing `admin`/`staff` email → **rejected (`403 FORBIDDEN`)** so customer OAuth can never escalate into staff/admin privileges.
- Duplicate email on register → clean `409 CONFLICT` (or generic check — see security design in `architecture.md`).
- Customer login cannot access `/api/v1/admin/*` (`403 FORBIDDEN`).

---

### F5 — Order Accept / Reject Workflow + Delivery Date/Time + Admin Mobile + Auto-Refund *(New Change Request)*

**User Story:** As an admin, when a confirmed order arrives, I want to **Accept** it (setting a promised delivery date & time) or **Reject** it (with a short reason, releasing stock and refunding online payments), and the customer must immediately see the decision, time, and contact number.

**New Order State Machine:**
```text
placed  ──►  accepted  ──►  packed  ──►  shipped  ──►  out-for-delivery  ──►  delivered
  │             │              │
  ├──► rejected │              │
  └──► cancelled └──► cancelled └──► cancelled
```
- **Admin UI display mapping:** `placed` continues serializing as `"new"` on admin list responses (or `"pending_review"`? Keep `"new"` for backward compatibility with existing Expo screens!).
- **Terminal states:** `delivered`, `cancelled`, `rejected` (zero outgoing transitions).

**Required Behavior:**
1. **Accept (`POST /api/v1/admin/orders/:id/accept`):**
   - Only allowed when `status === 'placed'`.
   - Required body: `{ deliveryDateTime: ISO-8601 future timestamp, note?: string }`.
   - Server validates `deliveryDateTime` is in the future (and reasonable range, e.g., within next 60 days).
   - Server snapshots:
     - `acceptedAt = NOW()`
     - `acceptedById = actorId`
     - `deliveryDateTime`
     - `adminContactPhone` (from `settings.shopContactPhone` OR accepting admin's `users.phone` — per client decision!)
   - Records `OrderEvent` (`status: 'accepted'`), creates `AuditLog` (`ORDER_ACCEPTED`), enqueues customer notification (Web Push + SMS/Email backup), and broadcasts live SSE event.
   - **Customer sees:** Status **Accepted**, formatted **delivery date & time** (IST), and **admin mobile number**.
2. **Reject (`POST /api/v1/admin/orders/:id/reject`):**
   - Only allowed when `status === 'placed'`.
   - Required body: `{ reason: string (3–300 chars) }`.
   - Inside one atomic DB transaction:
     - Conditional update `WHERE status = 'placed'` → prevents double-reject / accept-vs-reject race!
     - Releases all reserved stock (`reserved -= qty`) and records `stock_movements`.
     - Records `OrderEvent` (`status: 'rejected'`, `note: reason`), `cancelReason: reason`, `rejectedAt = NOW()`, `rejectedById = actorId`.
     - Writes `AuditLog` (`ORDER_REJECTED`).
   - **Refund handling for paid online orders:**
     - If `paymentStatus === 'paid'` and Razorpay is configured **and** client approves auto-refund: call existing `AfterSaleService.issueRefund()` (atomic reservation + idempotent gateway refund + Sentry capture on failure; on gateway error set `needsManualRefund = true` + Sentry alert so money is never silently lost!).
     - If client prefers manual review (or Razorpay fails): set `needsManualRefund = true` and alert admin.
   - Enqueues customer notification (Web Push + SMS/Email backup with rejection reason) and broadcasts live SSE event.
3. **Dashboard KPIs:** Include `rejected` alongside `cancelled` as excluded from revenue/order totals; count `placed` orders in `actionItemsCount`.

**Acceptance Criteria:**
- Concurrent `Accept` + `Reject` on the same order → **exactly one succeeds (`200`), the other gets `409 INVALID_STATUS_TRANSITION`**.
- `Accept` without a valid future `deliveryDateTime` → `400 VALIDATION_ERROR`.
- `Reject` without a reason → `400 VALIDATION_ERROR`.
- `Reject` releases 100% of reserved stock and (when enabled) triggers refund or sets `needsManualRefund = true`.
- Customer `GET /api/v1/orders/:id` returns `deliveryDateTime`, `adminContactPhone` (when accepted), and `cancelReason` (when rejected).

---

### F6 — Real-Time Push Notifications (FCM Mobile + Web Push) + Tap-to-Open PDF *(New Change Request)*

**User Story:** As an admin, my phone must ring/buzz immediately via FCM when a new COD or paid online order arrives, and tapping the notification must open that order's PDF. As a customer, I want browser/web push alerts when my order is accepted, rejected, shipped, or delivered (with SMS/email backup).

**Required Behavior:**
1. **Device Token Registration:**
   - `POST /api/v1/devices/push-token` (authenticated — staff/admin **and** customers) registers `{ token, platform: 'android' | 'ios' | 'web', deviceLabel? }` tied to `req.auth.user.id`.
   - `DELETE /api/v1/devices/push-token` unregisters the token on logout (and when an admin disables a staff account, **all** of that user's push tokens are deactivated immediately!).
2. **Staff FCM Push (Admin App):**
   - Fired via the existing `outbound_messages` outbox worker (channel: `'push'`) so transient Firebase outages retry with exponential backoff (`30s → 2m → 8m → 32m → dead_letter`) without losing alerts!
   - Payload includes `{ title, body, data: { type: 'NEW_ORDER', orderId, orderNumber, action: 'OPEN_PDF' } }`.
   - On Android/iOS tap, Expo notification handler navigates directly to `/orders/<orderId>?openPdf=1` (or downloads & opens the PDF with the bearer JWT — **never** embed an unauthenticated public PDF link containing customer PII!).
3. **Customer Web Push (Next.js Website):**
   - When the customer enables notifications in the browser, register the Web Push / FCM web token via `POST /api/v1/devices/push-token` (`platform: 'web'`).
   - Send push on `order_accepted`, `order_rejected`, `order_shipped`, `order_out_for_delivery`, `order_delivered`.
   - **Always keep SMS/email as backup** if the customer hasn't granted push permission or push delivery fails (HTTP 410 / invalid token auto-deactivates stale tokens!).

**Acceptance Criteria:**
- New COD order or newly paid online order sends FCM push to all active staff/admin devices.
- Disabled staff user receives **zero** pushes.
- Invalid/uninstalled FCM token (`UNREGISTERED` / `NotRegistered`) is automatically deactivated in DB.
- Tapping the push notification opens the exact order's PDF **after checking auth** (no unauthenticated PII URL).

---

### F7 — Live Reload-Free Order Status Updates (SSE) *(New Change Request)*

**User Story:** When an admin accepts or rejects my order, my open Order Detail page on the website updates automatically without refreshing the page.

**Required Behavior:**
1. **Server-Sent Events (`GET /api/v1/orders/:id/stream`):**
   - Authenticated (owning customer or staff/admin; IDOR returns `404`).
   - Streams `text/event-stream` events: `order_updated` payload `{ id, status, deliveryDateTime, adminContactPhone, cancelReason, updatedAt }`.
   - Sends heartbeat comment `: keepalive\n\n` every `25s` so proxies (Render/Nginx/Cloudflare) never drop idle connections.
   - Graceful fallback: if client disconnects or browser doesn't support SSE cleanly, existing polling (`GET /api/v1/orders/:id`) still works.
2. **Multi-instance note:** For a single Node instance, an in-process `OrderEventBus` (`EventEmitter`) works immediately; when scaling to multiple replicas, swap the bus adapter behind the same interface for **PostgreSQL `LISTEN/NOTIFY`** (zero extra Redis dependency required!) or Redis Pub/Sub.

**Acceptance Criteria:**
- Customer keeps `/orders/:id` open → Admin clicks **Accept** → customer page updates to **Accepted** + delivery time + admin mobile number within ~1–2 seconds with **no manual reload**.
- Customer A attempting to open `/api/v1/orders/<B's orderId>/stream` receives `404 NOT_FOUND`.

---

## 3. Client Confirmations Required Before Coding F2–F7

| # | Question | Blocks | Recommended Default |
| :-: | :--- | :--- | :--- |
| **Q1** | Exact approved Bathinda pincode list (city only vs entire district)? | F2 | Seed city pincodes (`151001`–`151005` verified by client) into `serviceable_pincodes` table so client can edit anytime |
| **Q2** | Keep **Phone OTP** alongside Google + Email/Password, or remove it completely? | F4 | Keep behind `ENABLE_PHONE_OTP=true` until client confirms cutover |
| **Q3** | Keep transitional `email` login on `/auth/login` or strictly `username`-only right away? | F3 | Accept `username` strictly for Admin App; keep seed script generating default username for existing admin |
| **Q4** | On **Reject**, auto-refund paid online orders immediately via Razorpay, or flag `needsManualRefund = true`? | F5 | Auto-refund when Razorpay is configured, with automatic fallback to `needsManualRefund = true` + Sentry alert on gateway failure |
| **Q5** | Which admin mobile number shows on Acceptance: shared shop number (`settings.shopContactPhone`) or accepting admin's `users.phone`? | F5 | `settings.shopContactPhone` (fallback to accepting admin's `users.phone` so personal numbers aren't exposed accidentally) |
