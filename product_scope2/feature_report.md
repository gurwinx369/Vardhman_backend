# Feature Status Cross-Check Report

> **Date:** 29 December 2026
> **Complaint Reviewed:** [Vardhman feature status and required changes (1).pdf](./Vardhman%20feature%20status%20and%20required%20changes%20(1).pdf) *(dated 29 Dec 2026 — note inside the PDF explicitly states it was written from the older 24 Dec 2026 handover document without checking source code or the 26–27 Dec integration work)*
> **Original Spec Checked Against:** [Vardhman_Backend_Work.docx](../product_scope/Vardhman_Backend_Work.docx) *(dated 21 Dec 2026)* + `backend/product_scope/*.md`
> **Codebase Checked:** Actual backend source (`backend/prisma/schema.prisma`, `backend/src/**`) and wired Expo Admin App (`app/**`, `src/**`) as of commit `1759684` / `8e3757a`.

---

## 1. Executive Summary

Out of the **10 items** raised in the complaint PDF:
- **3 items are already DONE in code** (2 were missing from the PDF only because source code wasn't checked; 1 was already fixed and verified on a physical Android phone on 26–27 Dec).
- **1 item is PARTLY done** (in-app new-order notification + PDF invoice exist, and PDF contains all requested fields — only the push-tap-to-PDF UX and gating online order notifications to post-payment remain).
- **6 items are genuinely NOT built — and ALL 6 were NOT in `Vardhman_Backend_Work.docx` (they are new Change Requests, not unfinished original scope).**

| # | Requirement From Complaint PDF | PDF Claim | Actual Code Status | Listed in Old `Vardhman_Backend_Work.docx`? | Classification |
| :-: | :--- | :--- | :--- | :--- | :--- |
| **1** | Customer login at checkout (Google, or email + password + reset) | Not done | **Not built** (currently phone OTP only) | **NO** — Doc §2 explicitly specifies **phone OTP** for customers | **Change Request** |
| **2** | Admin app login with username + password only (admin resets password) | Change needed | **Not built** (uses email + password + emailed reset link; bcrypt IS used) | **NO** — Doc §2 explicitly specifies **email + password** & emailed reset link | **Change Request** |
| **3** | Orders only from Bathinda (approved pincode allowlist on server) | Not done | **Not built** (accepts any valid 6-digit Indian pincode) | **NO** — Doc §17 lists *"Delivery areas, fees and time?"* as an open client question | **Change Request** *(needs city vs district confirmation)* |
| **4** | Name, house address, 10-digit mobile & pincode compulsory | Not confirmed | **DONE & enforced by Zod** on server + copied to `addressSnapshot` | **YES** — Doc §7 & §9 | **Complete (verified in code)** |
| **5** | Order PDF with customer & product details | Partly done | **DONE in backend** (`pdfkit` A4 PDF has name, mobile, full address, all items & totals; accessible to both customer & staff/admin). Admin App UI button not added yet. | **YES** — Doc §11 (`GET /orders/:id/invoice`) | **Backend Complete** *(Admin App download button is frontend work)* |
| **6** | PDF reaches admin via notification (tap opens PDF) + online notifies only after payment | Not done | **Partly done / 1 nuance found:** In-app notification stores `meta.orderId` (no push tap handler yet). **Gap:** `orderService.ts` currently fires `notifyNewOrder()` immediately on order create for **both COD and unpaid online orders** (not gated to post-payment). | **Split:** In-app alert **YES** (Doc §12); Push-to-PDF **NO**; post-payment gate **not explicitly specified** | **Enhancement + Change Request** *(recommend fixing online notification gate regardless)* |
| **7** | Real-time push notifications (FCM mobile + web push) | Not done | **Not built** (zero Firebase/FCM/Web Push code or device token table; uses in-app DB alerts + Resend email / TextBee SMS worker) | **NO** — Doc §12 specifies only in-app alerts + background SMS/email | **Change Request** |
| **8** | Admin accepts/rejects order & customer sees Accepted/Rejected + reason + auto-refund + live update | Not done | **Not built** (statuses are `placed → packed → shipped → out-for-delivery → delivered` or `cancelled`; no WebSocket/SSE live push; pre-ship cancel flags `needsManualRefund = true`) | **NO** — Doc p. 2 & §9 mandate the exact 6 statuses above; zero accept/reject or WebSocket spec | **Change Request** |
| **9** | Delivery date/time & admin mobile number shown on acceptance | Not done | **Not built** (`Order` has optional free-text `eta` only; no required `deliveryDateTime` or `adminPhone`) | **NO** — Doc §9 lists only optional `eta`, `courier`, `trackingNumber` | **Change Request** |
| **10** | Admin can edit products, images & prices (and reflect on website) | Backend written, app pending | **DONE & verified on physical phone** (Admin App wired with `PATCH`, UUID `editId`, real login, `expo-file-system` upload, `variantId`, string sizes, `inSet`/`color`, `Keep as draft`). Only the separate Next.js website UI remains frontend work. | **YES** — Doc §3, §5, §15, §17 | **Admin App + Backend Complete** *(Next.js website wiring is frontend team work)* |

---

## 2. Detailed Item-by-Item Cross-Check

### 1. Customer Login at Checkout (Google + Email/Password)
- **What exists in code:**
  - `backend/src/routes/authRoutes.ts`: `POST /auth/otp/request` and `POST /auth/otp/verify` for customers; `POST /auth/login` (email/password) and `POST /auth/password/{forgot,reset}` currently exist for password auth (customer login on `/auth/login` is blocked with `401` per original spec).
  - Browsing products/schools and viewing public catalog already require **no login**.
- **What the old spec (`Vardhman_Backend_Work.docx`, p. 3–4, §2) actually says:**
  > *"Customers sign in by phone OTP. Staff and admins use email and password."*
  - **Zero mention** of Google OAuth, customer email sign-up, or removing phone OTP anywhere in `Vardhman_Backend_Work.docx` or `product_scope/*.md`.
- **Verdict:** **Change Request** (requires Google OAuth client ID/token verification, customer registration endpoint, cart-merge trigger after sign-in, and explicit confirmation before removing phone OTP).

### 2. Admin App Login With Username + Password Only
- **What exists in code:**
  - `backend/prisma/schema.prisma`: `User` model has `email`, `phone`, `passwordHash` (**bcrypt** — verified), `role`, `active` — **no `username` column**.
  - `backend/src/validators/auth.schema.ts`: `loginSchema` requires `email` + `password`.
  - Password reset uses emailed reset token (`POST /auth/password/forgot` + `/reset`).
- **What the old spec (`Vardhman_Backend_Work.docx`, p. 3–4, §2) actually says:**
  > *"Staff and admins use email and password."*
  > `POST /auth/password/forgot` — *"Email a staff reset link."*
  - **Zero mention** of `username` or admin-overriding another admin/staff password.
- **Verdict:** **Change Request** (requires DB migration adding unique `username`, updating login/staff endpoints, adding admin-set-password endpoint, and updating Admin App login screen).

### 3. Orders Only From Bathinda
- **What exists in code:**
  - `backend/src/validators/user.schema.ts`: `pincodeSchema` checks `/^[1-9]\d{5}$/` (any valid 6-digit Indian pincode). No Bathinda allowlist check exists on address save or order creation.
- **What the old spec (`Vardhman_Backend_Work.docx`, p. 18, §17) actually says:**
  - Under *"Ask the client first"*: **`"☐ Delivery areas, fees and time?"`**
  - **Zero mention** of "Bathinda" or pincode `151001`–`151xxx` anywhere in `Vardhman_Backend_Work.docx` or `product_scope/*.md`.
- **Verdict:** **Change Request.** Also requires client confirmation on exact approved pincode list (city only vs entire district) before implementing.

### 4. Compulsory Name, House Address, 10-Digit Mobile & Pincode
- **What exists in code (`backend/src/validators/user.schema.ts` lines 36–44):**
  ```ts
  export const addressBodySchema = z.object({
    name: z.string().trim().min(2).max(100),      // Compulsory
    phone: indianPhoneSchema,                     // Compulsory: normalized + strictly /^\+91[6-9]\d{9}$/ (10-digit Indian mobile)
    line: z.string().trim().min(4).max(250),      // Compulsory house / street address
    city: z.string().trim().min(2).max(80),       // Compulsory
    state: z.string().trim().min(2).max(80),      // Compulsory
    pincode: pincodeSchema,                       // Compulsory: strictly /^[1-9]\d{5}$/ (6-digit Indian pincode)
    isDefault: z.boolean().optional(),
  });
  ```
  - `POST /api/v1/orders` requires a valid `addressId` belonging to the authenticated user and copies all 6 fields into the immutable `orders.addressSnapshot` (`backend/src/services/orderService.ts` lines 335–342).
  - An order **cannot** be placed without all of these fields passing server-side Zod validation.
- **What the old spec (`Vardhman_Backend_Work.docx`, p. 8 & 10–11, §7 & §9) actually says:** `addresses` (`name, phone, line, city, state, pincode`) + immutable `addressSnapshot`.
- **Verdict:** **Already DONE and verified in code.** (The PDF flagged this as "Not confirmed" only because it did not inspect `user.schema.ts`.)

### 5. Order PDF With Customer & Product Details
- **What exists in code (`backend/src/utils/pdfInvoice.ts` + `backend/src/services/afterSaleService.ts` lines 374–419):**
  - Endpoint: `GET /api/v1/orders/:id/invoice` — returns `application/pdf` generated by `pdfkit`.
  - **Access control:** Available to **both** the owning customer AND any `staff`/`admin` user.
  - **Fields rendered on the PDF:**
    - Seller name, optional address & GSTIN
    - Order number, IST date/time, order status, payment method & payment status
    - Customer **name**, **full address** (`line`, `city`, `state`, `pincode`), and **mobile number** (`Phone: ...`)
    - Every product ordered (`nameSnapshot`, `schoolSnapshot`, `size`, `qty`, unit price, line total)
    - Subtotal, discount (+ coupon code), delivery fee, and grand total
- **What the old spec (`Vardhman_Backend_Work.docx`, p. 13, §11) actually says:** `GET /orders/:id/invoice` — *"PDF invoice."*
- **Verdict:** **Backend DONE.** Only adding a **"View / Download PDF"** button inside the Expo Admin App Order Detail screen remains frontend work.

### 6. PDF Reaches Admin via Notification + Online Payment Timing
- **What exists in code:**
  - `backend/src/services/notificationService.ts` (`notifyNewOrder`) creates an in-app `notifications` record with `meta: { orderId, orderNumber }`, so tapping a notification in the app has the `orderId` needed to open `/api/v1/orders/:id/invoice`.
  - **Real code gap discovered:** In `backend/src/services/orderService.ts` lines 365–369, `notifyNewOrder(order.id)` is called immediately when an order row is created — meaning **unpaid online orders also trigger the admin alert before Razorpay confirms payment**!
    *(Online orders should move `notifyNewOrder` to `paymentService.ts` when payment is confirmed, leaving COD to notify immediately on create.)*
  - No FCM push notification or PDF tap handler exists yet.
- **What the old spec (`Vardhman_Backend_Work.docx`, p. 13–14, §12) actually says:**
  > *"Alert staff on new order, low stock and exchange request."*
  - Does **not** mention push notifications opening a PDF, and does **not** explicitly state the online-vs-COD notification split.
- **Verdict:** **Partly done.** Gating online-order alerts to post-payment confirmation is a **quick, high-value fix** we should make regardless. Tapping an FCM push notification to open the PDF is a **Change Request** tied to item #7.

### 7. Real-Time Push Notifications (FCM Mobile + Web Push)
- **What exists in code:**
  - In-app DB alerts (`notifications`, `notification_reads`) + background `outbound_messages` worker sending email (Resend) and SMS (TextBee dev gateway).
  - Zero `firebase-admin`, zero `fcm` / `web-push` packages, zero `device_tokens` / `push_subscriptions` tables anywhere in `backend/`.
- **What the old spec (`Vardhman_Backend_Work.docx`, p. 13–14, §12) actually says:**
  - Only specifies `GET /admin/notifications`, `POST .../read`, `POST .../mark-all-read`, and *"Send customers order SMS and email from a background job."*
  - **Zero mention** of Firebase, FCM, mobile push, or web push anywhere in the `.docx` or `product_scope/*.md`.
- **Verdict:** **Change Request** (requires Firebase project/credentials, `device_tokens` table, registration endpoints, FCM sender, Expo push/FCM client setup, and web push service worker).

### 8. Admin Accepts or Rejects Order (+ Live Updates & Auto-Refund)
- **What exists in code:**
  - `OrderStatus` enum in `backend/prisma/schema.prisma`: `placed`, `packed`, `shipped`, `out_for_delivery`, `delivered`, `cancelled`.
  - Admin API maps `placed` → `"new"` (`out_for_delivery` → `"out-for-delivery"`).
  - Forward-only transitions; `cancelled` allowed from `placed` or `packed` (releases reserved stock). Pre-ship cancel of paid online orders sets `needsManualRefund = true` for admin review (per explicit earlier decision while refund policy remained open).
  - No `accepted`/`rejected` statuses, no automatic refund on reject, and no WebSocket/SSE live push to customer order page.
- **What the old spec (`Vardhman_Backend_Work.docx`, p. 2 & 11, Rules + §9) actually says:**
  > *"Order status: placed, packed, shipped, out-for-delivery, delivered, cancelled. Admin responses show placed as new."*
  > *"An order can move from placed to delivered."*
  - **Zero mention** of Accept/Reject, WebSockets, or SSE anywhere in the `.docx` or `product_scope/*.md`.
- **Verdict:** **Change Request** (touches DB enum, order state machine, refund flow, real-time channel, Admin App, and Next.js website).

### 9. Delivery Date/Time & Admin Mobile Number Shown on Acceptance
- **What exists in code:**
  - `Order` has an optional free-text `eta: String?` field (`PATCH /api/v1/admin/orders/:id/status`).
  - No structured `deliveryDateTime` column and no `adminPhone` field stored or returned to customers.
- **What the old spec (`Vardhman_Backend_Work.docx`, p. 10, §9) actually says:**
  - Lists only `eta`, `courier`, `trackingNumber` — **no** required delivery date/time and **no** admin mobile number exposed on acceptance.
- **Verdict:** **Change Request** (depends on item #8).

### 10. Admin Can Edit Products, Images & Prices
- **What the PDF says:** *"Backend written, app pending"* (lists 4 fixes needed: `editId` UUID bug, `PATCH` vs `PUT`, real login + turn off sample data, keep `variantId` + string sizes).
- **What ACTUALLY exists in code as of 26–27 Dec (`master` @ `1759684` / `vardhman_fullapp` @ `e282c52`):**
  - **ALL 4 fixes listed in the PDF are ALREADY DONE and verified on a real physical Android phone!**
    - `editId` handled as string UUID (`app/products/new.jsx`).
    - Updates use **`PATCH`** (`src/data/repositories/productsRepository.js` & `schoolsRepository.js`).
    - Real JWT login + refresh rotation wired (`EXPO_PUBLIC_USE_MOCK_DATA=false`).
    - `variantId`, string `size`, `inSet`, and `sizes[].color` all preserved.
    - Native Android `expo-file-system` binary upload fixed (photos & school logos load cleanly from private Backblaze B2 proxy).
    - `Keep as draft` and `Mark as IN SET item` toggles fixed and verified.
  - Full proof: [final.md](../verification/final.md) & [05-frontend-issues-fixed.md](../verification/05-frontend-issues-fixed.md).
  - **Still pending (frontend team):** Connecting the separate **Next.js customer website** UI to the live public APIs (`GET /api/v1/products`, `/products/:id`, `/categories`, `/schools`, `/schools/:slug`).
- **What the old spec (`Vardhman_Backend_Work.docx`, p. 5–7 & 18) actually says:** Backend edit APIs (§3, §5) + *"Website: use APIs in place of data/*.js"* (§17).
- **Verdict:** **Backend + Expo Admin App DONE.** The PDF was simply referencing the older 24 Dec handover before the 26–27 Dec fullstack verification work.

---

## 3. Recommended Next Steps Before Sign-Off

1. **Confirm scope boundary with the client / Sohel:**
   - **Original spec (`Vardhman_Backend_Work.docx`)** is essentially **complete** on backend + Expo Admin App. Only the **online-order notification timing fix** (item #6) and the **Admin App PDF viewer button** (item #5) are small follow-ups worth knocking out right away.
   - Items **#1, #2, #3, #7, #8, #9** are **new Change Requests** (not in the 21 Dec work document) and should be formally scoped, estimated, and agreed upon before coding.
2. **Collect these 4 client answers first** (required before building the Change Requests):
   - Should **phone OTP** be removed or kept alongside Google + Email/Password?
   - Does **Bathinda** mean city pincodes only (e.g., `151001`–`151005`) or the entire Bathinda district? (Need exact pincode list.)
   - On **Reject**, should paid online orders **auto-refund immediately** via Razorpay or remain manual admin review?
   - Which **admin mobile number** should be displayed to customers on order acceptance (one shared shop number in `settings`, or the accepting admin's `users.phone`)?
3. **Share updated repo links with the reviewer:** Point Sohel to `backend/verification/final.md` and `backend/verification/05-frontend-issues-fixed.md` (not just the 24 Dec handover) so item #4 and item #10 are marked resolved immediately.
