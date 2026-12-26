# 02 — Frontend Wiring Guide (Expo Admin App)

> **Audience:** Mobile/frontend engineers wiring or running the Vardhman Admin App against the live backend.

---

## 1. Environment Switch (`EXPO_PUBLIC_USE_MOCK_DATA`)

The single switch lives in `src/data/config.js`:

| Env Variable | Demo Preview Mode | Live Backend Mode |
| :--- | :--- | :--- |
| `EXPO_PUBLIC_USE_MOCK_DATA` | `true` (default in `__DEV__` if unset) | `false` |
| `EXPO_PUBLIC_API_BASE_URL` | *(ignored)* | `http://localhost:4000` (iOS sim / web)<br>`http://10.0.2.2:4000` (Android emulator)<br>`https://api.yourdomain.com` (production — **HTTPS enforced**) |

> **Never commit `.env` files.** Keep real values in local `.env` (gitignored) or EAS Secrets / environment profiles.
> Production builds (`!__DEV__`) refuse non-`https://` `EXPO_PUBLIC_API_BASE_URL` values with `INSECURE_BASE_URL`.

---

## 2. Layered Architecture Inside `src/`

```text
Expo Screens (app/**/*.jsx)
   │  call actions only
   ▼
Zustand Stores (src/store/useAuthStore.js, src/store/useAppStore.js)
   │  USE_MOCK_DATA=true  → src/demo/* (in-memory preview)
   │  USE_MOCK_DATA=false → Repositories below
   ▼
Repositories (src/data/repositories/*.js)
   │  productsRepository, schoolsRepository, ordersRepository,
   │  notificationsRepository, staffRepository
   │  call uploadImageAsset() for local file:// URIs before POST/PATCH
   ▼
DTO Mappers (src/data/mappers/*.js)
   │  productMapper, schoolMapper, orderMapper, notificationMapper
   ▼
API Client & Endpoints (src/services/api/client.js, endpoints.js)
   │  Bearer JWT injection, single-flight 401 refresh, X-Total-Count,
   │  presigned PUT uploads, normalized { code, message, status, details }
   ▼
Backend REST API (/api/v1/*)
```

---

## 3. What Each Wired Module Does

### `src/services/api/endpoints.js`
Single source of truth for all admin paths:
- **Auth:** `/api/v1/auth/{login,refresh,logout,me}`
- **Uploads:** `POST /api/v1/admin/uploads/presign`
- **Products:** `GET/POST /api/v1/admin/products`, `GET/PATCH/DELETE /api/v1/admin/products/:id`
- **Schools:** `GET/POST /api/v1/admin/schools`, `GET/PATCH/DELETE /api/v1/admin/schools/:id`
- **Inventory & Dashboard:** `POST /api/v1/admin/variants/:variantId/stock-adjustments`, `GET /api/v1/admin/inventory/low-stock`, `GET /api/v1/admin/dashboard/summary`
- **Orders & After-Sale:** `GET /api/v1/admin/orders/recent`, `GET /api/v1/admin/orders`, `GET /api/v1/admin/orders/:id`, `PATCH /api/v1/admin/orders/:id/status`, `POST /api/v1/admin/orders/:id/refund`, `GET /api/v1/admin/exchanges`, `PATCH /api/v1/admin/exchanges/:id`
- **Staff (admin-only):** `GET/POST /api/v1/admin/staff`, `PATCH /api/v1/admin/staff/:id`
- **Notifications:** `GET /api/v1/admin/notifications`, `POST /api/v1/admin/notifications/:id/read`, `POST /api/v1/admin/notifications/mark-all-read`

### `src/services/api/client.js`
- Stores **both** access token (`vardhman_auth_token`) and refresh token (`vardhman_refresh_token`) in `expo-secure-store`.
- **Single-flight token refresh:** If multiple parallel requests return `401` when the 15-minute access token expires, only **one** `POST /api/v1/auth/refresh` request runs; all others await the rotated token and retry once.
  - Auth endpoints (`/auth/login`, `/auth/refresh`, `/auth/logout`) are excluded from auto-refresh to prevent loops.
  - If refresh fails, SecureStore is cleared and `onSessionExpired()` logs the user out to `/login`.
- **`requestWithMeta()` / `getWithMeta()`:** Parses the **`X-Total-Count`** response header alongside the bare JSON array body.
- **`uploadImageAsset({ uri, folder, contentType, sizeBytes })`:**
  1. If `uri` is already `http://` or `https://`, returns it immediately (no re-upload on edit).
  2. Otherwise reads the local file URI into a binary `Blob` via `fetch(uri)`.
  3. Calls `POST /api/v1/admin/uploads/presign` with `{ folder, contentType, sizeBytes }`.
  4. Performs direct `PUT` of the binary bytes to `presigned.uploadUrl` (no `Authorization` header!).
  5. Returns `presigned.fileUrl` (Backblaze B2 proxy URL in dev, CDN/R2/S3 URL in prod).

### `src/data/mappers/`
- **`productMapper.js`:**
  - `normalizeCategorySlug`: maps the 7 canonical slugs (`shirts`, `trousers`, `skirts`, `blazers`, `sweaters`, `accessories`, `footwear`) and legacy UI labels (e.g. `"Shirts and tops"` → `"shirts"`).
  - `mapProductToApi`: converts display classes (`"Nursery"`, `"Class 1"`) to canonical backend codes (`"N"`, `"1"`) via `displayToClassCode()`, turns empty `schoolId` into `null`, keeps `size` as a string, preserves variant UUID `id` on edits, and filters `photos` to valid HTTP(S) URLs.
  - `mapProductFromApi`: preserves `variantId` and string `size`, converts `classLevels`/`classes` back to display labels, and calculates `totalStock`, `status`, and `classesSummary`.
- **`schoolMapper.js`:** Maps `board`, `classLevels` (`displayToClassCode` / `codeToDisplayClass`), `logoUrl`, `showInCustomerApp`, `address`, `location`, `slug`, `shortName`, and `productCount`.
- **`orderMapper.js`:** Adds `mapOrderDetailFromApi` (normalizing `nameSnapshot` → `name`, `schoolSnapshot` → `school`, `placed` → `new`, `out_for_delivery` → `out-for-delivery`) and `mapExchangeFromApi`.
- **`notificationMapper.js`:** Formats `time` into display `timestamp` while keeping ISO `createdAt` and `group` (`TODAY` / `YESTERDAY` / `EARLIER`).

### `src/store/useAuthStore.js` & `src/store/useAppStore.js`
- **`useAuthStore`:**
  - Registers `setSessionExpiredHandler` when `!USE_MOCK_DATA`.
  - `hydrate()` reads `AUTH_TOKEN_KEY` and calls `GET /api/v1/auth/me` (auto-refreshing if needed).
  - `login()` blocks `customer` role accounts (`admin` and `staff` only).
  - `logout()` calls `POST /api/v1/auth/logout` with `{ refreshToken }` and always clears SecureStore.
- **`useAppStore`:**
  - Starts with empty arrays when `!USE_MOCK_DATA` (zero fake demo data flashing on screen).
  - `loadInitialData()` fetches products, schools, orders, exchanges, dashboard summary, recent orders, low stock, and notifications in parallel — and fetches `/admin/staff` **only when `user.role === 'admin'`** so `staff` accounts never hit a `403`.
  - Mutations (`addProduct`, `updateProduct`, `deleteProduct`, `adjustVariantStock`, `addSchool`, `updateSchool`, `deleteSchool`, `updateOrderStatus`, `updateExchangeStatus`, `inviteStaff`, `updateStaff`, `markNotificationAsRead`, `markAllNotificationsAsRead`) call the real backend and refresh affected slices (`dashboardSummary`, `schools`, `products`, `lowStockItems`).

### `app/login.jsx`
- When `USE_MOCK_DATA === false`, removes the prefilled `demo1234` password, demo role quick-buttons, and "No backend required" copy so real staff/admin credentials are entered cleanly.
- When `USE_MOCK_DATA === true`, preserves the exact one-tap Demo Admin / Demo Staff preview experience.

---

## 4. Running the Admin App Locally Against the Backend

```bash
# Terminal 1 — Start backend (uses backend/.env)
cd backend
npm run dev

# Terminal 2 — Start Expo Admin App wired to live backend
cd ..
# PowerShell:
$env:EXPO_PUBLIC_USE_MOCK_DATA="false"
$env:EXPO_PUBLIC_API_BASE_URL="http://localhost:4000"   # use http://10.0.2.2:4000 on Android emulator
npx expo start
```

> **Physical device testing:** Replace `localhost` with your computer's LAN IP? Note: `imageUrl.ts` intentionally only allows `localhost`, `127.0.0.1`, and `10.0.2.2` over HTTP in dev — for physical devices, use an HTTPS tunnel (`ngrok` / `cloudflared`) and set `STORAGE_PUBLIC_BASE_URL` + `EXPO_PUBLIC_API_BASE_URL` to that HTTPS URL.
