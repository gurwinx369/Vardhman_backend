# 03 — End-to-End Integration Flows

> Exact step-by-step HTTP flows linking the **Expo Admin App**, **Backend API**, **Neon PostgreSQL**, **Backblaze B2**, and the **Public Customer Website**.

---

## 1. Admin Login → Session Refresh → Logout

1. `POST /api/v1/auth/login`
   - Request: `{ "email": "admin@example.com", "password": "********" }`
   - Response (`200`): `{ "token": "<15m JWT>", "refreshToken": "<opaque 30d>", "user": { "id", "name", "email", "role": "admin" } }`
   - App saves both tokens into `expo-secure-store`.
2. `GET /api/v1/auth/me` (on app reload / `hydrate()`)
   - Header: `Authorization: Bearer <token>`
   - Response (`200`): current user object. Role must be `admin` or `staff`.
3. `POST /api/v1/auth/refresh` (automatic, single-flight on `401`)
   - Request: `{ "refreshToken": "<old>" }`
   - Response (`200`): `{ "token": "<new JWT>", "refreshToken": "<rotated>" }`
   - Old refresh token is invalidated (reuse detection revokes all sessions for that user).
4. `POST /api/v1/auth/logout`
   - Request: `{ "refreshToken": "<current>" }`
   - Revokes session server-side; app clears SecureStore.

---

## 2. Presigned Image Upload (Backblaze B2 Private Bucket + Backend Proxy)

```mermaid
sequenceDiagram
  participant App as Expo Admin App
  participant API as Backend (/api/v1)
  participant DB as Neon Postgres
  participant B2 as Backblaze B2 (Private)

  App->>API: POST /admin/uploads/presign { folder, contentType, sizeBytes }
  API->>DB: Insert uploaded_assets (attached=false, UUID objectKey)
  API-->>App: 200 { uploadUrl, fileUrl, objectKey, expiresInSec: 300, headers }
  App->>B2: PUT <uploadUrl> (binary bytes, NO Authorization header)
  B2-->>App: 200 OK
  App->>API: POST /admin/products { ..., photos: [fileUrl] }
  API->>DB: Mark uploaded_assets attached=true
  Note over API,B2: Customer website requests GET fileUrl
  API->>B2: GetObject(objectKey)
  B2-->>API: Image bytes
  API-->>App: 200 image/png (served via backend proxy)
```

---

## 3. Add School → Visible on Customer Website

1. Admin submits `app/schools/new.jsx`.
2. `schoolsRepository.create()` uploads local logo via `uploadImageAsset({ folder: 'schools' })`.
3. `mapSchoolToApi()` sends `POST /api/v1/admin/schools`:
   ```json
   {
     "name": "Greenfield Public School",
     "shortName": "GPS",
     "board": "CBSE",
     "classLevels": ["N", "LKG", "1", "2"],
     "logoUrl": "http://localhost:4000/api/v1/uploads/files/schools/<uuid>.png",
     "showInCustomerApp": true
   }
   ```
4. Backend creates the school (`201 Created`) with generated `slug`.
5. **Website check:** `GET /api/v1/schools` immediately includes the school (when `showInCustomerApp: true`).

---

## 4. Add Product → Immediately Reflected on Customer Website

1. Admin submits `app/products/new.jsx`.
2. `productsRepository.create()` uploads all local photos via `ensureUploadedImageUrls(photos, 'products')`.
3. `mapProductToApi()` sends `POST /api/v1/admin/products` with canonical category slug, `schoolId` UUID (or `null` for Universal), `classLevels[]`, `inSet`, `draft: false`, and `variants[]` (string sizes, `price <= mrp`).
4. Backend saves `products`, `product_variants` (prices in integer paise), `product_images`, and marks `uploaded_assets` attached.
5. **Website reflection (zero cache lag):**
   - `GET /api/v1/products` — includes new product, `X-Total-Count` incremented, `image`, `price` (rupees), `sizes[]` (strings), `inSet`, `schoolTag`.
   - `GET /api/v1/products/:id` — returns full product detail and variant list.
   - `GET /api/v1/categories` — updates category `minPrice`.
   - `GET /api/v1/schools/:slug` — includes product inside `uniforms[]`.

---

## 5. Edit Product, Stock Adjustment, and Draft Hide

- **Edit (`PATCH /api/v1/admin/products/:id`):** Sends updated fields + existing `variantId`s as `variants[].id` so variants update in place without losing order history references.
- **Stock Adjustment (`POST /api/v1/admin/variants/:variantId/stock-adjustments`):**
  - Body: `{ "delta": 5, "reason": "Restock" }`
  - Runs atomically in DB, inserts `stock_movements` + `audit_logs`, triggers low-stock alert if below threshold, and updates `available` on public `GET /api/v1/products/:id`.
- **Hide Draft (`PATCH /api/v1/admin/products/:id` with `{ "draft": true }`):**
  - Public `GET /api/v1/products/:id` immediately returns **`404 NOT_FOUND`**.
  - Product remains visible in Admin `GET /api/v1/admin/products`.

---

## 6. Orders, Exchanges, Refunds, and Staff

| Flow | Endpoint | Notes |
| :--- | :--- | :--- |
| List orders | `GET /api/v1/admin/orders?status=&query=&page=&limit=` | Returns bare array + `X-Total-Count`. DB `placed` maps to `"new"`. |
| Update order status | `PATCH /api/v1/admin/orders/:id/status` | Forward-only (`placed → packed → shipped → out-for-delivery → delivered`; `cancelled` allowed from `placed`/`packed`). UI `"new"` maps to `"placed"`. |
| Issue refund | `POST /api/v1/admin/orders/:id/refund` | **Admin only** (`staff` gets `403`). |
| List / update exchange | `GET /api/v1/admin/exchanges`, `PATCH /api/v1/admin/exchanges/:id` | Same-product size swap; `requested → approved/rejected`, `approved → completed/rejected`. |
| Staff management | `GET/POST /api/v1/admin/staff`, `PATCH /api/v1/admin/staff/:id` | **Admin only** (`staff` gets `403`). Disabling a staff user revokes all active refresh sessions immediately. |
| Dashboard KPIs | `GET /api/v1/admin/dashboard/summary` | IST (`Asia/Kolkata`) day boundaries. |
| Notifications | `GET /api/v1/admin/notifications`, `POST .../read`, `POST .../mark-all-read` | Per-staff read receipts. |
