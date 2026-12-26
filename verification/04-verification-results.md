# 04 — Verification Results

> **Date:** 2026-12-26
> **Branch / Base Commit:** `master` (local changes on top of `3ee54e5`, not pushed)

---

## 1. Summary Table

| Check | Command / Scope | Result |
| :--- | :--- | :--- |
| Root dependency install | `npm ci` | **PASS** (exit 0 — 537 packages installed) |
| Expo SDK compatibility | `npx expo install --check` | **PASS** (`Dependencies are up to date`) |
| Expo health check | `npx expo-doctor` | **PASS** (`20/20 checks passed. No issues detected!`) |
| Backend typecheck | `cd backend && npm run typecheck` (`tsc --noEmit`) | **PASS** (exit 0) |
| Backend production build | `cd backend && npm run build` (`prisma generate && tsc`) | **PASS** (exit 0, Prisma Client v6.19.3) |
| Backend unit & integration tests | `cd backend && npm test` (`vitest run`) | **PASS** (**33/33 test files, 102/102 tests passed**, incl. new `imageUrl.test.ts`) |
| Expo Android JS/Hermes bundle | `EXPO_PUBLIC_USE_MOCK_DATA=false EXPO_PUBLIC_API_BASE_URL=http://localhost:4000 npx expo export --platform android --output-dir <scratch>` | **PASS** (1,349 modules bundled in 23.3s, `entry-*.hbc` 3.3 MB; exported only to scratch dir, repo stays clean) |
| Live Fullstack E2E smoke test | Compiled `backend/dist/server.js` + Neon DB + private Backblaze B2 + real `src/data/mappers/{product,school,order}Mapper.js` | **PASS** (exit 0 — **10/10 steps passed** + full cleanup) |

---

## 2. Live Fullstack End-to-End Test Breakdown

All steps executed against the real Neon PostgreSQL database and private Backblaze B2 bucket proxy:

1. `GET /api/v1/health` → `200 OK`
2. **Admin Auth:** `POST /api/v1/auth/login` (`200`) → `GET /api/v1/auth/me` (`200`, role `admin`) → `POST /api/v1/auth/refresh` (`200`, rotated token pair)
3. **Backblaze B2 Upload + Proxy:** `POST /api/v1/admin/uploads/presign` (`200`) for both `schools` and `products` → direct `PUT` of 68-byte PNG → `GET` returned `fileUrl` via backend proxy (`200`, exact 68 bytes)
4. **School Creation via `mapSchoolToApi()`:** `POST /api/v1/admin/schools` (`201`, with `logoUrl` pointing to local dev proxy) → `mapSchoolFromApi()` preserved `board`, `logoUrl`, and display `classes` → immediately visible on public `GET /api/v1/schools`
5. **Product Creation via `mapProductToApi()`:**
   - Intentionally passed legacy label `"Shirts and tops"` → normalized to canonical `"shirts"`
   - Passed `classLevels` via `displayToClassCode()` → `["N", "LKG", "1", "2"]`
   - Passed string sizes `["28", "30", "M"]` + B2 proxy `fileUrl` + `inSet: true` + `draft: false`
   - Backend returned `201 Created`
   - `mapProductFromApi()` preserved string sizes `["28", "30", "M"]`, total `stock: 20`, and all 3 `variantId` UUIDs
6. **Public Customer Website Reflection:**
   - `GET /api/v1/products?limit=100` → product present with `X-Total-Count`, `price: 499`, `mrp: 599`, `image: <proxyUrl>`, `inSet: true`, `sizes: ["28", "30", "M"]`
   - `GET /api/v1/products/:id` → `200 OK`
   - `GET /api/v1/categories` → `shirts` category has non-null `minPrice`
   - `GET /api/v1/schools/:slug` → product present inside `uniforms[]`
7. **Edit & Stock Adjustment:**
   - `PATCH /api/v1/admin/products/:id` (with `variantId`s preserved) → updated price to `525`
   - `POST /api/v1/admin/variants/:variantId/stock-adjustments` (`delta: +5`) → `201 Created`, `stock: 15, reserved: 0, available: 15`
   - Public `GET /api/v1/products/:id` immediately showed `price: 525` and `available: 15`
8. **Draft Hide:** `PATCH /api/v1/admin/products/:id` (`{ "draft": true }`) → public `GET /api/v1/products/:id` returned **`404 NOT_FOUND`**
9. **Admin List Endpoints & Pagination Headers:** All returned `200 OK` with `X-Total-Count` present (`/admin/products`, `/admin/schools`, `/admin/orders`, `/admin/exchanges`, `/admin/staff`, `/admin/inventory/low-stock`, `/admin/notifications`) + `/admin/dashboard/summary` returned `200 OK`
10. **Logout:** `POST /api/v1/auth/logout` succeeded

---

## 3. Bugs Caught & Fixed During Verification

- **Smoke test script caught `objectKey` vs `key`:** Confirmed `POST /api/v1/admin/uploads/presign` returns `{ uploadUrl, fileUrl, objectKey, expiresInSec, headers }` (`src/services/api/client.js` already read the right fields).
- **Smoke test script caught `201 Created` on stock adjustments:** `POST /api/v1/admin/variants/:id/stock-adjustments` returns `201` (new `stock_movements` record).
- **Backend `tsconfig.json` isolation:** During root `npm ci`, `tsc --noEmit` in `backend/` momentarily picked up parent `node_modules/@types/react`. Added `"typeRoots": ["./node_modules/@types"]` to `backend/tsconfig.json`.

---

## 4. Cleanup Confirmation

- Temporary test `product`, `product_variants`, `product_images`, `stock_movements`, `audit_logs`, `school`, `uploaded_assets` rows were deleted from Neon PostgreSQL.
- Both temporary 68-byte PNG objects were deleted from the private Backblaze B2 bucket.
- Android bundle export was written only to the conversation scratch folder (no build artifacts added to the repo).
- No `.env` or secret values were printed or committed.

---

## 5. Not Verified (Remaining Manual Checks)

- Interactive UI taps inside a live Android/iOS simulator or physical device (e.g., picking an image from gallery via `expo-image-picker`, typing into forms, verifying `expo-secure-store` persistence across app restarts).
- Real customer website UI rendering (we verified the exact public REST APIs the website consumes).
- Remember: before pushing or deploying to production, set real `https://` URLs for `EXPO_PUBLIC_API_BASE_URL` and `STORAGE_PUBLIC_BASE_URL`, and keep `NODE_ENV=production` so `http://localhost` image URLs are blocked.
