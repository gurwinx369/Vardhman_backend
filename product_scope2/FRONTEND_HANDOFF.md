# Frontend Handoff — Phases 0–4 New Features & Integration Guide

> **Date:** 30 December 2026
> **Base API prefix:** `/api/v1`
> **Full API spec:** [`backend/openapi.yaml`](../openapi.yaml)
> **Status:** All backend endpoints, Prisma migrations (**18/18**), unit/integration tests (**38/38 files, 123/123 tests**), live E2E smoke tests, and physical Android FCM dev-build tests are **complete and verified**.

---

## 1. Quick Overview — What's New

| Feature | Backend Status | Expo Admin App Status | Next.js Website Work |
| :--- | :--- | :--- | :--- |
| **Post-payment online order alert gate** | Done (COD alerts immediately; online alerts strictly after capture/restore) | Done (Alerts tab + PDF tap works) | None (just complete Razorpay `/verify` or webhook) |
| **Bathinda district pincode allowlist** (`23` pincodes seeded) | Done (server-enforced on address save & order create) | Not yet (no admin pincode UI) | **Required** (show inline warning + handle `422`) |
| **Admin/Staff `username` + password login & admin reset** | Done (strictly username-only; email rejected `400`) | Done (`app/login.jsx`, `app/staff/index.jsx`) | Only if web admin panel uses `/auth/login` |
| **Customer login at checkout** (Google + Email/Password + reset) | Done (role forced to `customer`, pre-hijack defense) | N/A | **Required** (checkout login modal, Google button, cart merge) |
| **Order Accept / Reject** + IST delivery time + shop contact phone + auto-refund | Done (atomic race-safe, stock release, refund fallback) | Done (`app/orders/[id].jsx`, **Store Settings UI pending**) | **Required** (show `accepted`/`rejected`, time, phone, reason) |
| **FCM Mobile & Web Push** + tap-to-open PDF | Done (outbox worker, live token lookup, stale cleanup) | Done (`expo-notifications`, dev build tested on phone) | **Optional/Recommended** (register web FCM token) |
| **Live reload-free order updates (SSE)** | Done (`GET /orders/:id/stream`) | N/A | **Required** (`EventSource` on `/orders/[id]`) |

---

## 2. Breaking Changes — Read First!

1. **`POST /api/v1/auth/login` is strictly `username` + `password` only.**
   - Sending `{ email, password }` now returns **`400 VALIDATION_ERROR`**.
   - Use `{ username, password }` (lowercase, `3–32` chars, `[a-z0-9._-]`). Seeded admin username: `sam`.
2. **New `OrderStatus` values:** `accepted` and `rejected`.
   - New forward-only lifecycle:
     ```text
     placed (admin: "new") -> accepted -> packed -> shipped -> out-for-delivery -> delivered
     placed -> rejected | cancelled
     accepted | packed -> cancelled
     ```
   - `delivered`, `cancelled`, and `rejected` are terminal.
3. **`PATCH /api/v1/admin/orders/:id/status` no longer accepts `accepted` or `rejected` (`400`).**
   - Use `POST /api/v1/admin/orders/:id/accept` and `POST /api/v1/admin/orders/:id/reject`.
4. **Out-of-area pincodes are blocked on the server (`422 PINCODE_NOT_SERVICEABLE`).**
   - Enforced at `POST /user/addresses`, `PUT /user/addresses/:id`, and **re-checked at `POST /orders`**.
5. **New error codes** in `{ code, message, details }`:
   - `PINCODE_NOT_SERVICEABLE` (`422`)
   - `CONFLICT` (`409`)
   - `SERVICE_UNAVAILABLE` (`503` — e.g. `/auth/google` if `GOOGLE_CLIENT_ID` is unset)

---

## 3. Next.js Customer Website — Required Changes

> **Web cookie & CSRF rule:** Always send `X-Client-Type: web` on auth requests so the backend sets `httpOnly` cookies (`vsu_access`, `vsu_refresh`) and returns `csrfToken`. Send `X-CSRF-Token: <csrfToken>` and `credentials: 'include'` on all mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`).

### A. Guest Cart + Checkout Sign-In (Google & Email/Password)
1. Let guests browse and keep their cart in `localStorage`.
2. At checkout, if not signed in, show **Continue with Google** or **Email + Password** (Login / Sign Up / Forgot Password).
3. **Endpoints:**
   - **Sign up:** `POST /api/v1/auth/register` (`X-Client-Type: web`)
     ```json
     { "name": "Priya", "email": "priya@example.com", "password": "min 10 chars", "phone": "9876543210" }
     ```
     - `phone` is optional at sign-up (still compulsory in delivery address at checkout!).
     - Returns `201` `{ user, csrfToken }`. Duplicate email/phone → `409 CONFLICT`.
     - Any client-sent `role` is ignored; server always assigns `customer`.
   - **Customer login:** `POST /api/v1/auth/customer/login` (`X-Client-Type: web`)
     ```json
     { "email": "priya@example.com", "password": "..." }
     ```
     - Returns `200` `{ user, csrfToken }`. Wrong password / staff email / disabled / Google-only → generic `401`.
   - **Google Sign-In:** `POST /api/v1/auth/google` (`X-Client-Type: web`)
     - Use Google Identity Services button with your `GOOGLE_CLIENT_ID` → send returned `credential` as `idToken`:
       ```json
       { "idToken": "<google_id_token>" }
       ```
     - Returns `200` `{ user, csrfToken }`.
     - Staff/admin email → **`403 FORBIDDEN`** (show message: *"Please sign in with the admin app."*).
     - Invalid/unverified token → `401 UNAUTHENTICATED`.
     - *Note:* When Google links to a previously unverified email/password customer, the backend clears the unverified password and revokes old sessions (pre-hijack protection).
   - **Forgot / Reset password (now supports customers too):**
     - `POST /api/v1/auth/password/forgot` `{ "email": "..." }` → always `200` generic message.
     - Build `/reset-password?token=...` page calling `POST /api/v1/auth/password/reset` `{ "token": "...", "newPassword": "min 10 chars" }`.
   - **Phone OTP feature flag:** `/auth/otp/request` and `/auth/otp/verify` remain mounted while `ENABLE_PHONE_OTP=true` (return `404` when `false`).
4. **Merge guest cart immediately after login:**
   ```http
   PUT /api/v1/user/cart
   Content-Type: application/json
   X-CSRF-Token: <csrfToken>
   credentials: include

   { "items": [{ "variantId": "<uuid>", "qty": 2 }], "merge": true }
   ```
   Then clear `localStorage` cart and redirect back to `/checkout`.

### B. Bathinda District Pincode Check
1. **Load active pincodes (public):** `GET /api/v1/serviceable-pincodes`
   ```json
   [{ "pincode": "151001", "area": "Bathinda HO", "city": "Bathinda" }]
   ```
   *(23 Bathinda district pincodes are seeded.)*
2. **Warn early in cart/checkout quote:** `POST /api/v1/checkout/quote` accepts optional `"pincode": "151001"` and returns `"serviceable": true | false`.
3. **Handle server hard-reject:** On `POST /user/addresses`, `PUT /user/addresses/:id`, and `POST /orders`, catch `422` with `code === "PINCODE_NOT_SERVICEABLE"` and show `error.message` cleanly.
4. Keep delivery **name, full street address, 10-digit Indian mobile number, city, state, and 6-digit pincode** compulsory on the checkout address form.

### C. Display Accept / Reject Decision, Delivery Time & Shop Phone
`GET /api/v1/orders/:id` and `GET /api/v1/orders` now return:
```json
{
  "id": "...",
  "number": "VU-1024",
  "status": "accepted",
  "deliveryDateTime": "2026-12-31T11:30:00.000Z",
  "adminContactPhone": "+919876500001",
  "acceptedAt": "2026-12-29T21:38:57.535Z",
  "rejectedAt": null,
  "cancelReason": null,
  "needsManualRefund": false
}
```
- **When `status === "accepted"`:** Format `deliveryDateTime` in `Asia/Kolkata` (IST) and show a clickable `tel:` link for `adminContactPhone` (if non-null).
- **When `status === "rejected"`:** Show `cancelReason`. If `paymentStatus === "refunded"`, show *"Refund initiated"*; if `needsManualRefund === true`, show *"Refund under manual review by our team"*.
- **When `status === "placed"`:** Show *"Awaiting shop confirmation"* (for online orders, remind users payment is completed first).

### D. Live Reload-Free Order Updates (SSE)
On the customer Order Detail page (`/orders/[id]`):
```js
const es = new EventSource(`${API_URL}/api/v1/orders/${orderId}/stream`, {
  withCredentials: true, // sends httpOnly vsu_access cookie — NEVER put JWT in URL!
});

es.addEventListener('connected', (e) => {
  // { id, status }
});

es.addEventListener('order_updated', (e) => {
  const patch = JSON.parse(e.data);
  // { id, number, status, deliveryDateTime, adminContactPhone, cancelReason, needsManualRefund?, updatedAt }
  setOrder((prev) => (prev ? { ...prev, ...patch } : prev));
});

es.onerror = () => {
  // Browser retries automatically; keep a gentle GET /orders/:id fallback if needed.
};

// Always clean up on unmount:
return () => es.close();
```
- Backend sends `: keepalive` every `25s` and sets `X-Accel-Buffering: no`.
- If Customer A requests Customer B's order stream, backend returns `404 NOT_FOUND`.

### E. Web Push Notifications (Optional / Recommended)
1. When the customer grants browser Notification permission, obtain an FCM Web token using the Firebase Web SDK + service worker (`firebase-messaging-sw.js`).
2. Register it (with `X-CSRF-Token` & `credentials: 'include'`):
   ```http
   POST /api/v1/devices/push-token
   { "token": "<fcm_web_token>", "platform": "web", "deviceLabel": "Chrome Desktop" }
   ```
3. Unregister on logout:
   ```http
   DELETE /api/v1/devices/push-token
   { "token": "<fcm_web_token>" }
   ```
4. SMS/email remain active as automatic backup whenever push permission isn't granted.

---

## 4. Expo Admin App — What's Done vs Remaining

### Already Done in This Repo (Verified on Physical Android Dev Build)
- Strict `username` + `password` login (`app/login.jsx`, `useAuthStore.js`).
- Staff create (username + password, optional email) + **Reset Password** bottom sheet (`app/staff/index.jsx`).
- Order **Accept** (IST date/time), **Reject** (mandatory reason), **Cancel**, **View Order PDF** (`app/orders/[id].jsx`).
- Real FCM token registration on login/hydrate, unregister on logout (`src/services/pushNotifications.js`).
- Cold-start & warm-start push tap → `/orders/<orderId>?openPdf=1` → auto-fetches uncached order via `fetchOrderById()` and launches the authenticated PDF viewer.
- `app.config.js` + `eas.json` configured to inject `GOOGLE_SERVICES_JSON` as an EAS secret file.

### Remaining Frontend Work (Admin App / Web Admin)
1. **Store Settings Screen (important!):**
   - Currently `shopContactPhone` is `null`, so accepted orders show no contact number unless the accepting user has `users.phone`.
   - Wire a screen under **More → Store Settings** to:
     - `GET /api/v1/admin/settings`
     - `PATCH /api/v1/admin/settings` with `{ shopContactPhone: "9876500001" }` (plus `deliveryFee`, `freeDeliveryAbove`, `exchangeDays`, `dailyRevenueTarget`).
2. **Serviceable Pincodes Screen (optional admin management):**
   - `GET /api/v1/admin/serviceable-pincodes?page=&limit=&active=&query=` (`staff`/`admin`)
   - `POST /api/v1/admin/serviceable-pincodes` `{ pincode, area, city?, active? }` (`admin` only)
   - `PATCH /api/v1/admin/serviceable-pincodes/:pincode` `{ area?, city?, active? }` (`admin` only)

---

## 5. New Backend Environment Variables

*(Names only — keep real values in hosting secrets / `.env`, never commit!)*

| Variable | Required? | Default / Behavior if Blank |
| :--- | :--- | :--- |
| `SEED_ADMIN_USERNAME` | Optional | Derived from `SEED_ADMIN_EMAIL` local part (`sam` currently) |
| `ENABLE_PHONE_OTP` | Optional | `true` (`false` returns `404` on `/auth/otp/*`) |
| `GOOGLE_CLIENT_ID` | For Google Sign-In | Comma-separated client ID(s); blank fails closed (`503`) |
| `AUTO_REFUND_ON_REJECT` | Optional | `true` (`false` flags `needsManualRefund = true` instead) |
| `FIREBASE_PROJECT_ID` | For FCM Push | Blank uses `DevPushSender` |
| `FIREBASE_CLIENT_EMAIL` | For FCM Push | Blank uses `DevPushSender` |
| `FIREBASE_PRIVATE_KEY` | For FCM Push | Escaped `\n` on one line inside quotes |
| `ORDER_SSE_HEARTBEAT_MS` | Optional | `25000` |

> **Deployment note:** Make sure the **Next.js storefront URL** is added to **both**:
> 1. Backend `CORS_ORIGINS` (comma-separated, no trailing slash, no `*` in production)
> 2. Google Cloud Console → OAuth Client → **Authorized JavaScript origins**
> 3. Run `npm run prisma:migrate:deploy && npm run prisma:generate` on deploy (**18 migrations** total).

---

## 6. Final Frontend Sign-Off Checklist

- [ ] Guest adds item to cart → signs in with **Google** at checkout → cart merges cleanly (`merge: true`)
- [ ] Guest signs up with **Email + Password** → forgot/reset password email flow works
- [ ] Non-Bathinda pincode (e.g. `110001`) shows error (`422 PINCODE_NOT_SERVICEABLE`); Bathinda (`151001`) succeeds
- [ ] Admin logs in with **`username` + `password`** only (`{ email }` rejected `400`)
- [ ] Admin sets **`shopContactPhone`** via Store Settings (`PATCH /api/v1/admin/settings`)
- [ ] Start online Razorpay checkout without paying → **0** Admin App notifications; complete test payment → **1** push notification rings phone
- [ ] Keep `/orders/[id]` open on website → **Accept** order on Admin phone → page updates **live (no reload)** to **Accepted + IST delivery time + shop contact phone**
- [ ] Place paid online test order → **Reject** with reason → page updates live to **Rejected + reason**, stock released, Razorpay test refund triggered (or flagged `needsManualRefund: true` if gateway fails)
- [ ] Tap FCM notification on Admin phone → opens exact order and loads PDF invoice with customer name, mobile, full address, and items
- [ ] Edit product price/image in Admin App → visible immediately on the Next.js storefront
