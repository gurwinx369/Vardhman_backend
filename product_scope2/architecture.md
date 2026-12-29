# Architecture & Security Design — Partial & New Features

> **Date:** 29 December 2026
> **Follows:** `backend-dev-guidelines` (`Routes → Controllers → Services → Repositories → DB`, `BaseController`, `asyncErrorWrapper`, `unifiedConfig`, Zod, Sentry, DI, BFRI) & `backend-security-coder` (OWASP Top 10, zero-trust auth, atomic concurrency, PII/secret hygiene).
> **Companion docs:** [feature_details.md](./feature_details.md) · [implementation.md](./implementation.md)

---

## 1. Backend Feasibility & Risk Index (BFRI)

Formula: `BFRI = (Architectural Fit + Testability) − (Complexity + Data Risk + Operational Risk)` (scale `1–5` per dimension, range `-10 → +10`).

| Feature | Arch Fit | Testability | Complexity | Data Risk | Ops Risk | **BFRI** | Rating & Action |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **F1** Post-payment online order alert gate + PDF UI | 5 | 5 | 1 | 1 | 2 | **+6** | **Safe** — ship immediately |
| **F2** Bathinda pincode allowlist (`serviceable_pincodes`) | 5 | 5 | 1 | 2 | 1 | **+6** | **Safe** — standard table + guard |
| **F3** Admin username/password login + admin reset | 5 | 5 | 2 | 2 | 3 | **+3** | **Moderate** — add auth & session-revocation tests |
| **F4** Customer Google OAuth + email/password checkout login | 4 | 4 | 3 | 2 | 3 | **0** | **Risky** — isolate `GoogleTokenVerifier` interface, add role-escalation tests |
| **F5** Order Accept/Reject + delivery time + auto-refund | 5 | 4 | 3 | 4 | 3 | **-1** | **High-Risk Transaction** — atomic state transition + refund reservation + concurrency tests required |
| **F6** FCM Mobile + Web Push (via outbox worker) | 5 | 4 | 3 | 1 | 3 | **+2** | **Risky** — isolate `PushSender` behind DI interface + outbox retry/dead-letter |
| **F7** Live Order Updates (SSE stream) | 4 | 4 | 2 | 1 | 2 | **+3** | **Moderate** — isolate `OrderEventBus` interface, strict IDOR check + heartbeat |

*(Every feature scoring ≤ 3 requires targeted unit + HTTP integration + race tests and Sentry monitoring before merge.)*

---

## 2. Database Schema Evolution (Additive, Backward-Compatible Prisma Migrations)

### Migration 1 — `serviceable_pincodes` (F2)
```prisma
model ServiceablePincode {
  pincode   String   @id @db.VarChar(6)
  area      String   @db.VarChar(120)
  city      String   @default("Bathinda") @db.VarChar(80)
  active    Boolean  @default(true)
  createdAt DateTime @default(now()) @map("created_at")
  updatedAt DateTime @updatedAt @map("updated_at")

  @@index([active, city])
  @@map("serviceable_pincodes")
}
```
- **SQL CHECK:** `CHECK (pincode ~ '^[1-9][0-9]{5}$')`

### Migration 2 — Auth Enhancements: `username` & `googleSub` (F3, F4)
```prisma
model User {
  // ...existing fields...
  username        String?   @unique @db.VarChar(32)
  googleSub       String?   @unique @map("google_sub")
  emailVerifiedAt DateTime? @map("email_verified_at")
  // Relations:
  deviceTokens    DevicePushToken[]
}
```
- **Partial SQL CHECK / Index:**
  - `username` always stored lowercased (`^[a-z0-9._-]{3,32}$`).
  - Backfill existing seeded admin user with a deterministic username before enforcing `NOT NULL` at the **application layer** for new `staff`/`admin` creates (keeps `customer` rows nullable).

### Migration 3 — Order Accept / Reject & Delivery Contact (F5)
```prisma
enum OrderStatus {
  placed
  accepted          // NEW
  packed
  shipped
  out_for_delivery @map("out-for-delivery")
  delivered
  cancelled
  rejected          // NEW
}

model Setting {
  // ...existing fields...
  shopContactPhone String? @map("shop_contact_phone") @db.VarChar(20)
}

model Order {
  // ...existing fields...
  deliveryDateTime  DateTime? @map("delivery_date_time")
  adminContactPhone String?   @map("admin_contact_phone") @db.VarChar(20)
  acceptedAt        DateTime? @map("accepted_at")
  acceptedById      String?   @map("accepted_by_id") @db.Uuid
  rejectedAt        DateTime? @map("rejected_at")
  rejectedById      String?   @map("rejected_by_id") @db.Uuid
}
```
- **PostgreSQL Enum Safety:** `ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'accepted';` and `'rejected'` **must run outside a multi-statement transaction** (Prisma handles this cleanly when placed in its own migration file with no conflicting UPDATE referencing the new enum value in the same transaction!).
- **Backward Compatibility:** Existing `orders` remain `placed` / `packed` / etc. Zero destructive column drops.

### Migration 4 — Push Notification Tokens & Outbox Channel (F6)
```prisma
enum PushPlatform {
  android
  ios
  web
}

model DevicePushToken {
  id          String       @id @default(uuid()) @db.Uuid
  userId      String       @map("user_id") @db.Uuid
  token       String       @unique
  platform    PushPlatform
  deviceLabel String?      @map("device_label") @db.VarChar(80)
  active      Boolean      @default(true)
  lastSeenAt  DateTime     @default(now()) @map("last_seen_at")
  createdAt   DateTime     @default(now()) @map("created_at")
  user        User         @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId, active])
  @@index([platform, active])
  @@map("device_tokens")
}
```
- Extend existing `OutboundChannel` enum with `push` (`ALTER TYPE "OutboundChannel" ADD VALUE IF NOT EXISTS 'push';`).

---

## 3. Strict Layered Architecture Map (New & Updated Components)

Every change strictly respects **`Routes → Controllers → Services → Repositories → DB`**, constructor DI wired exclusively in `src/server.ts`, `BaseController`, `asyncErrorWrapper`, Zod validation middleware, and `unifiedConfig.ts`.

| Feature | Validator (`validators/*.schema.ts`) | Route (`routes/*Routes.ts`) | Controller (`controllers/*Controller.ts`) | Service (`services/*Service.ts`) | Repository (`repositories/*Repository.ts`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **F1** | *(none — reuse existing)* | *(none — reuse existing)* | `OrderController`, `PaymentController` | `OrderService` *(remove online notify)*, `PaymentService` *(call `notifyNewOrder` after capture)* | `NotificationRepository` *(existing `dedupeKey`)* |
| **F2** | `pincode.schema.ts` | `pincodeRoutes.ts` *(public + admin)* | `PincodeController` | `PincodeService` *(inject into `UserService` & `OrderService`)* | `PincodeRepository` |
| **F3** | `auth.schema.ts` (`usernameLoginSchema`), `staff.schema.ts` (`adminResetPasswordSchema`) | `authRoutes.ts`, `staffRoutes.ts` | `AuthController`, `StaffController` | `AuthService`, `StaffService` | `AuthRepository`, `StaffRepository` |
| **F4** | `auth.schema.ts` (`googleLoginSchema`, `registerCustomerSchema`, `customerLoginSchema`) | `authRoutes.ts` | `AuthController` | `AuthService` + `GoogleTokenVerifier` interface (`googleTokenVerifier.ts`) | `AuthRepository` |
| **F5** | `order.schema.ts` (`acceptOrderSchema`, `rejectOrderSchema`) | `orderRoutes.ts` | `OrderController` | `OrderService` *(inject `AfterSaleService.issueRefund` + `OrderEventBus`)* | `OrderRepository` *(atomic `acceptOrderAtomic` / `rejectOrderAtomic`)* |
| **F6** | `device.schema.ts` | `deviceRoutes.ts` | `DeviceController` | `DeviceService`, `NotificationService` + `PushSender` interface (`fcmPushSender.ts`) | `DeviceRepository`, `NotificationRepository` |
| **F7** | `order.schema.ts` (`orderIdParamSchema`) | `orderRoutes.ts` | `OrderController` (`streamOrder`) | `OrderEventBus` (`orderEventBus.ts` — `InMemoryOrderEventBus` / swappable `PgNotifyOrderEventBus`) | *(uses `OrderRepository.findOrderForCustomer` / `findAdminOrder` for authz)* |

---

## 4. API Contract (New & Updated Endpoints)

All paths under `/api/v1`. Bare JSON responses, `X-Total-Count` on list endpoints, `{ code, message, details }` errors, `X-Request-Id` on every response.

| Method & Path | Auth / Role | Request Body | Success Response | Key Error Codes |
| :--- | :--- | :--- | :--- | :--- |
| `GET /serviceable-pincodes` | Public | — | `200` `[{ pincode, area, city }]` | — |
| `GET /admin/serviceable-pincodes` | `staff`/`admin` | `?page=&limit=` | `200` array + `X-Total-Count` | `401`, `403` |
| `POST /admin/serviceable-pincodes` | `admin` | `{ pincode, area, city?, active? }` | `201` pincode row | `400`, `409` |
| `PATCH /admin/serviceable-pincodes/:pincode` | `admin` | `{ area?, active? }` | `200` pincode row | `400`, `404` |
| `POST /auth/login` *(updated)* | Public (rate-limited) | `{ username, password }` *(optionally `email` during transition)* | `200` `{ token, refreshToken?, user: { id, name, username, initials, role } }` | `401`, `429` |
| `POST /admin/staff/:id/reset-password` | `admin` | `{ newPassword }` (`min 10`) | `200` `{ reset: true }` (revokes all sessions + push tokens!) | `400`, `403`, `404` |
| `POST /auth/register` | Public (rate-limited) | `{ name, email, password, phone? }` | `201` `{ token, refreshToken?, user }` (`role` forced `'customer'`) | `400`, `409`, `429` |
| `POST /auth/customer/login` | Public (rate-limited) | `{ email, password }` | `200` `{ token, refreshToken?, user }` | `401`, `429` |
| `POST /auth/google` | Public (rate-limited) | `{ idToken }` | `200` `{ token, refreshToken?, user }` | `401`, `403` *(staff/admin email)*, `429` |
| `POST /admin/orders/:id/accept` | `staff`/`admin` | `{ deliveryDateTime, note? }` | `200` `OrderDto` (`status: "accepted"`, `deliveryDateTime`, `adminContactPhone`) | `400`, `404`, `409 INVALID_STATUS_TRANSITION` |
| `POST /admin/orders/:id/reject` | `staff`/`admin` | `{ reason }` (`3–300` chars) | `200` `OrderDto` (`status: "rejected"`, `cancelReason`, `needsManualRefund`) | `400`, `404`, `409 INVALID_STATUS_TRANSITION` |
| `POST /devices/push-token` | Any authenticated | `{ token, platform, deviceLabel? }` | `200` `{ registered: true }` | `400`, `401` |
| `DELETE /devices/push-token` | Any authenticated | `{ token }` | `204` | `401` |
| `GET /orders/:id/stream` | Owning `customer` or `staff`/`admin` | — | `200` `text/event-stream` (`event: order_updated`) | `401`, `404` *(IDOR safe)* |

### Updated Order Status Transition Map (Single Source of Truth)
```ts
export const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  placed: ['accepted', 'rejected', 'cancelled'],
  accepted: ['packed', 'cancelled'],
  packed: ['shipped', 'cancelled'],
  shipped: ['out_for_delivery'],
  out_for_delivery: ['delivered'],
  delivered: [],
  cancelled: [],
  rejected: [],
};
```
*(Admin list API continues mapping DB `placed` → `"new"` and `out_for_delivery` → `"out-for-delivery"`.)*

---

## 5. Key Sequence Diagrams

### A. COD vs Online Order Notification Gate + FCM → PDF Tap (F1 + F6)
```mermaid
sequenceDiagram
  participant Web as Customer Website
  participant API as Backend API
  participant Pay as Razorpay
  participant DB as Neon Postgres
  participant W as Outbox Worker
  participant FCM as Firebase FCM
  participant App as Admin Phone

  Web->>API: POST /api/v1/orders (paymentMethod)
  API->>DB: Validate Bathinda pincode + reserve stock + create order
  alt paymentMethod == "cod"
    API->>DB: createNotificationIfNew (dedupeKey: new_order:<id>) + enqueue push/SMS/email
  else paymentMethod == "upi" | "card"
    API->>Pay: Create Razorpay order
    API-->>Web: Return gatewayOrderId (NO staff notification yet!)
    Web->>Pay: Customer completes payment
    Pay->>API: POST /payments/webhook (or Web calls /payments/verify)
    API->>DB: Atomic capturePaymentAtomic()
    API->>DB: createNotificationIfNew (dedupeKey: new_order:<id>) + enqueue push/SMS/email
  end
  W->>DB: Claim due outbound_messages (FOR UPDATE SKIP LOCKED)
  W->>FCM: Send push { orderId, action: "OPEN_PDF" }
  FCM-->>App: Buzzes Admin Phone
  App->>API: Admin taps notification -> GET /api/v1/orders/:id/invoice (Bearer JWT)
  API-->>App: 200 application/pdf (customer + full items)
```

### B. Admin Accept / Reject → Auto-Refund + Live SSE Update (F5 + F7)
```mermaid
sequenceDiagram
  participant App as Admin Phone
  participant API as Backend API
  participant DB as Neon Postgres
  participant Rzp as Razorpay
  participant Bus as OrderEventBus (SSE)
  participant Web as Customer Order Page

  Web->>API: GET /api/v1/orders/:id/stream (open SSE)
  alt Admin taps ACCEPT
    App->>API: POST /admin/orders/:id/accept { deliveryDateTime }
    API->>DB: Atomic UPDATE WHERE status='placed' -> 'accepted' + deliveryDateTime + adminContactPhone + AuditLog
    API->>DB: Enqueue customer push + SMS/email backup
    API->>Bus: publish(order_updated)
    Bus-->>Web: event: order_updated (Accepted + time + admin phone)
  else Admin taps REJECT
    App->>API: POST /admin/orders/:id/reject { reason }
    API->>DB: Atomic UPDATE WHERE status='placed' -> 'rejected' + release reserved stock + AuditLog
    opt Paid online order
      API->>Rzp: initiateRefund() (fallback: needsManualRefund=true + Sentry alert)
    end
    API->>DB: Enqueue customer push + SMS/email backup (with reason)
    API->>Bus: publish(order_updated)
    Bus-->>Web: event: order_updated (Rejected + reason)
  end
```

---

## 6. Security Architecture & Threat Mitigations (`backend-security-coder`)

| Threat / OWASP Risk | Mitigation Enforced in Design |
| :--- | :--- |
| **Account Takeover / OAuth Spoofing** (`F4`) | Verify Google `idToken` cryptographically on the server via `google-auth-library` (`verifyIdToken` checking signature, issuer, expiry, `email_verified === true`, and exact `audience: GOOGLE_CLIENT_ID`). **Never** trust client-supplied `email` or `sub`. |
| **Privilege Escalation via Google Sign-In** (`F4`) | `/auth/register` hardcodes `role: 'customer'` (Zod strips any client `role`). `/auth/google` **refuses (`403`)** if the verified Google email matches an existing `staff` or `admin` account — customer OAuth can never grant admin access. |
| **Username Enumeration / Brute Force** (`F3`, `F4`) | Generic `401` across unknown username/email, wrong password, disabled account, and wrong role. Always run bcrypt comparison (dummy hash fallback when user not found) to reduce timing differences. Rate-limit `/auth/login`, `/auth/customer/login`, `/auth/register`, and `/auth/google`. |
| **Stale Sessions / Push Leakage After Disable or Password Reset** (`F3`, `F6`) | `POST /admin/staff/:id/reset-password` and disabling a staff account revoke **all** `sessions` **and** set `device_tokens.active = false` in the same transaction. |
| **Service Area Bypass** (`F2`) | Bathinda pincode allowlist checked on the **server** at `POST/PUT /user/addresses` **and re-checked inside `POST /orders`** against `serviceable_pincodes` (prevents frontend bypass or previously saved out-of-area addresses). |
| **Double-Accept / Accept-vs-Reject Race / Double Refund** (`F5`) | Conditional atomic `UPDATE orders SET status = ... WHERE id = $1 AND status = 'placed'`. Only 1 winner returns `200`; loser gets `409 INVALID_STATUS_TRANSITION`. Refunds reuse existing atomic `refundedAmount` reservation before calling Razorpay. |
| **Unauthenticated PII Exposure in PDFs** (`F1`, `F6`) | **Never** send pre-signed public PDF links in FCM push payloads. Push carries only `{ orderId, action: "OPEN_PDF" }`; the Admin App fetches `/api/v1/orders/:id/invoice` with its authenticated Bearer JWT. |
| **IDOR on Live Order Stream** (`F7`) | `GET /api/v1/orders/:id/stream` verifies `order.userId === req.auth.user.id` (for customers) or `staff`/`admin` role; returns `404` otherwise (never leaks whether the UUID exists). |
| **SSRF / Injection / Stale Push Tokens** (`F6`) | Never trust arbitrary push endpoints from clients — use official `firebase-admin` SDK (`messaging().sendEachForMulticast`) with validated token strings. Auto-deactivate tokens returning `messaging/registration-token-not-registered`. |
| **CSRF on New Auth & Cookie Routes** (`F4`, `F7`) | Existing `csrfMiddleware` protects all cookie-authenticated state-changing endpoints (`POST/PUT/PATCH/DELETE`). SSE uses `GET` with auth cookie or bearer header. *(For web `EventSource`, note browsers can't send custom `Authorization` headers, so rely on existing `httpOnly` session cookie + `credentials: 'include'` — zero JWT in query strings!)* |
| **Secret & PII Hygiene** (All) | Never log `idToken`, `password`, `newPassword`, raw FCM token, or `FIREBASE_PRIVATE_KEY`. Mask phone/email in logs. Capture unexpected errors via `Sentry.captureException`. |

---

## 7. New `unifiedConfig.ts` Environment Keys

*(Read **exclusively** inside `src/config/unifiedConfig.ts`; never use `process.env` elsewhere.)*

```env
# Feature flags (F4)
ENABLE_PHONE_OTP=true
GOOGLE_CLIENT_ID=                  # Web + mobile OAuth client ID (comma-separated if multiple audiences)

# Auto-refund behavior on Order Reject (F5)
AUTO_REFUND_ON_REJECT=true         # Falls back to needsManualRefund=true if Razorpay fails

# Firebase Cloud Messaging (F6 — mobile & web push)
FIREBASE_PROJECT_ID=
FIREBASE_CLIENT_EMAIL=
FIREBASE_PRIVATE_KEY=              # Stored escaped (\n) in env; decoded inside unifiedConfig.ts

# SSE tuning (F7)
ORDER_SSE_HEARTBEAT_MS=25000
```
