# 05 — Frontend Issues Fixed (Admin App Handoff Notes)

> **Purpose:** Clear summary of every bug found and fixed in the **Expo Admin App** (`app/`, `src/`, root config) so the frontend team understands **what broke, why it broke, how it was fixed, and how to avoid the same issues going forward**.
> **Base Commit:** `master` @ `3ee54e5`
> **Note on Backend:** For completeness, Section 4 lists the 3 small companion fixes made on the backend side as well.

---

## 1. Critical Integration Bugs (Prevented Frontend From Talking to Backend)

### 1. Stores Were Hardcoded to In-Memory Demo Data
- **Files:** `src/store/useAppStore.js`, `src/store/useAuthStore.js`
- **Issue:** Both Zustand stores imported `src/demo/*` and `demoAuthService` directly. Clicking **Save**, **Login**, **Update**, or **Delete** only mutated local RAM — **zero HTTP requests** were ever sent to the backend.
- **Fix:** Converted both stores to dual mode using `USE_MOCK_DATA` (`src/data/config.js`):
  - `EXPO_PUBLIC_USE_MOCK_DATA=false` → calls real repositories & `/api/v1/*` APIs.
  - `EXPO_PUBLIC_USE_MOCK_DATA=true` → keeps the offline in-memory preview working unchanged.
- **Prevention:** Never bypass `src/data/repositories/*` or hardcode demo services into production stores.

### 2. Product DTO Mapper Shape Mismatch (`400 VALIDATION_ERROR`)
- **File:** `src/data/mappers/productMapper.js`
- **Issue:**
  - `mapProductToApi` sent flat `{ price, mrp, stock, sizes }`, `classes: ""` (string), `schoolId: ""` (empty string — rejected by Zod `uuid().nullable()`), and display category labels (`"Shirts and tops"` instead of canonical slug `"shirts"`).
  - `mapProductFromApi` converted `size` with `Number(s.size) || 0` (turning `"M"`, `"XL"` into `0`!) and dropped `variantId`.
- **Fix:**
  - `mapProductToApi` now sends `{ name, schoolId: schoolId || null, category (slug), gender, description, classLevels[], draft, inSet, photos[], variants: [{ id?, size (string), sizeSortOrder, color, price, mrp, stock, lowStockThreshold? }] }`.
  - `mapProductFromApi` preserves string `size`, `variantId`, `color`, `isSetItem`, and display `classes`.
- **Prevention:** Always send `null` (never `""`) for optional UUIDs, keep uniform sizes as strings, and validate payloads against `backend/openapi.yaml`.

### 3. School DTO Mapper Shape Mismatch (`400 VALIDATION_ERROR`)
- **File:** `src/data/mappers/schoolMapper.js`
- **Issue:** Sent `affiliationBoard` instead of `board`, `classes` instead of `classLevels`, and dropped `logoUrl`.
- **Fix:** Mapped `board`, `classLevels[]` (`N`, `LKG`, `UKG`, `1`–`12` via `displayToClassCode()` / `codeToDisplayClass()`), `logoUrl`, `showInCustomerApp`, `address`, `location`, `slug`, `shortName`, and `productCount`.

### 4. Wrong HTTP Method on Updates (`404 NOT_FOUND`)
- **Files:** `src/data/repositories/productsRepository.js`, `src/data/repositories/schoolsRepository.js`
- **Issue:** `update()` sent **`PUT`**, while the backend update endpoints are **`PATCH`**.
- **Fix:** Switched both `update()` calls from `put(...)` to `patch(...)`.

### 5. Incomplete API Client & Missing Endpoints
- **Files:** `src/services/api/endpoints.js`, `src/services/api/client.js`, `src/data/repositories/ordersRepository.js`, `src/data/repositories/staffRepository.js` (new), `src/data/mappers/orderMapper.js`, `src/data/mappers/notificationMapper.js`
- **Issues:**
  - Missing endpoints: `uploads/presign`, `stock-adjustments`, `orders` (list/detail/status/refund), `exchanges` (list/update), `staff` (list/invite/update).
  - No refresh token storage or rotation on `401` (sessions died after 15 minutes).
  - Response header `X-Total-Count` was discarded (breaking pagination totals).
  - No presigned direct-to-object-storage image upload helper.
- **Fix:**
  - Added all missing canonical routes in `endpoints.js` and `staffRepository.js`.
  - Stored both `AUTH_TOKEN_KEY` and `AUTH_REFRESH_TOKEN_KEY` in `expo-secure-store`, with single-flight auto-refresh on `401` (excluding `/auth/login`, `/auth/refresh`, `/auth/logout` to prevent loops).
  - Added `requestWithMeta()` / `getWithMeta()` returning `{ data, totalCount }`.
  - Added `uploadImageAsset()` / `ensureUploadedImageUrls()` and `mapOrderDetailFromApi()` / `mapExchangeFromApi()`.

---

## 2. Physical-Phone & Runtime Bugs Found During Real-Device Testing

### 6. Bare `tsconfig.json` Broke All `@/*` Imports in Metro
- **File:** `tsconfig.json` (root)
- **Issue:** Running `npx expo start` auto-generated a bare `tsconfig.json` without `paths`. When both `tsconfig.json` and `jsconfig.json` exist, Metro reads **`tsconfig.json`**, causing:
  `Unable to resolve "@/components/layout" from "app\(tabs)\_layout.jsx"`.
- **Fix:** Updated `tsconfig.json` to include `"baseUrl": "."`, `"paths": { "@/*": ["./src/*"] }`, and `"exclude": ["node_modules", "backend", "dist"]`.
- **Prevention:** Always commit `tsconfig.json` alongside `jsconfig.json`.

### 7. Android `fetch(localFileUri).blob()` Uploaded `"File not found"` (14 Bytes)
- **Files:** `src/services/api/client.js`, `package.json`, `package-lock.json`
- **Issue:** On Android (Expo Go), `fetch("file:///data/.../ImagePicker/...")` returned a **14-byte ASCII text body: `"File not found"`**. Without checking `res.ok` or image bytes, the app presigned 14 bytes and uploaded `"File not found"` to Backblaze B2 with `Content-Type: image/jpeg`. Images returned `200 OK` from the proxy but could never decode!
- **Fix:**
  - Installed `expo-file-system` (SDK 58 compatible via `npx expo install expo-file-system`).
  - Rewrote `uploadImageAsset()` to use native `new File(uri)` + `file.upload(..., { httpMethod: 'PUT', uploadType: UploadType.BINARY_CONTENT })` on Android/iOS, verify `file.exists`, and validate **JPEG (`FF D8 FF`), PNG (`89 50 4E 47`), or WebP (`RIFF...WEBP`) magic bytes** **before** calling `/admin/uploads/presign`.
- **Prevention:** On React Native Android/iOS, never rely on `fetch(fileUri).blob()` for binary uploads; always use `expo-file-system` and verify MIME/magic bytes.

### 8. School Logos Were Never Rendered & Product Thumbs Got Stuck on Error
- **Files:** `src/components/schools/SchoolRow.jsx`, `src/components/dashboard/PartnerSchoolsCard.jsx`, `src/components/products/ProductThumb.jsx`
- **Issues:**
  - Both `SchoolRow` and `PartnerSchoolsCard` rendered a hardcoded `<Icon name="school" />` and ignored `school.logoUrl`.
  - `ProductThumb` never reset `hasError` when `uri` changed, so once an image failed (or got replaced during edit), it stayed stuck on the fallback icon.
- **Fix:** Rendered `school.logoUrl` via `expo-image` (with fallback icon on missing/error) in both school components, and added `useEffect(() => setHasError(false), [uri])` in `ProductThumb`.

### 9. Infinite `useEffect` Refetch Loop in Orders & Exchanges
- **Files:** `app/orders/index.jsx`, `app/exchanges/index.jsx`
- **Issue:** Both screens listed `allOrders` / `allExchanges` in the `useEffect` dependency array that triggered `fetchOrders()` / `fetchExchanges()`. In live mode, each fetch returned a new array reference, which updated `allOrders` / `allExchanges`, immediately re-triggering the fetch in a loop.
- **Fix:** Excluded `allOrders` / `allExchanges` from the `useEffect` deps when `!USE_MOCK_DATA` (keeping demo behavior intact when `USE_MOCK_DATA === true`).
- **Prevention:** Never include the state array being written by an async fetch in the same `useEffect` that triggers that fetch.

### 10. `Keep as draft` Toggle Was Silently Overridden on Save
- **File:** `app/products/new.jsx`
- **Issue:** The bottom `StickyActionBar` right button called `handleSave(false)`, overriding the `Keep as draft` switch! Toggling **Keep as draft** ON and tapping **UPDATE ITEM** / **PUBLISH ITEM** still published the product (`draft: false`).
- **Fix:** Changed the right button to call `handleSave(null)` so it respects the `isDraft` toggle, with dynamic button labels:
  - Toggle `OFF` → left: `SAVE DRAFT`, right: `PUBLISH ITEM` / `UPDATE ITEM`
  - Toggle `ON` → left: `PUBLISH NOW`, right: `SAVE AS DRAFT` / `UPDATE DRAFT`

### 11. `Toggle` Only Responded on the Tiny Switch Thumb
- **File:** `src/components/ui/Toggle.jsx`
- **Issue:** The row was a non-interactive `<View>`, so tapping the label or description did nothing on mobile.
- **Fix:** Wrapped the row in a `<Pressable>` with `accessibilityRole="switch"` and normalized `value={Boolean(value)}`.

### 12. Demo Badges, Hardcoded Credentials & `Reset Demo Data` Left Active in Live Mode
- **Files:** `app/login.jsx`, `src/components/layout/TabHeaderCard.jsx`, `src/components/dashboard/RecentOrdersCard.jsx`, `app/(tabs)/{index,products,notifications}.jsx`, `app/orders/{index,[id]}.jsx`, `app/exchanges/index.jsx`, `app/{products,schools}/new.jsx`, `app/staff/index.jsx`
- **Issues:**
  - `login.jsx` prefilled `admin@vardhman.demo` / `demo1234` and showed one-tap Demo Admin/Staff buttons even in live mode.
  - `TabHeaderCard` always showed the yellow `DEMO` chip and a **`Reset Demo Data`** menu action (which cleared live in-memory state when tapped!).
  - `RecentOrdersCard` and multiple screens displayed `"DEMO"` badges and `"in demo catalog"` copy in live mode.
- **Fix:** Gated all demo UI behind `USE_MOCK_DATA`; switched header/order pills to green **`LIVE`**, hid `Reset Demo Data`, cleared login defaults, and updated all alerts/subtitles for live mode.

---

## 3. Quick Summary Table for the Frontend Team

| # | Bug | Severity | Where |
| :--- | :--- | :--- | :--- |
| 1 | Stores hardcoded to `src/demo/*` (zero HTTP calls) | Blocker | `useAppStore.js`, `useAuthStore.js` |
| 2 | Product mapper flat payload + `""` UUID + numeric `size` | Blocker | `productMapper.js` |
| 3 | School mapper wrong keys + dropped `logoUrl` | Blocker | `schoolMapper.js` |
| 4 | `PUT` instead of `PATCH` on updates (`404`) | Blocker | `productsRepository.js`, `schoolsRepository.js` |
| 5 | Missing endpoints, token refresh, `X-Total-Count`, upload helper | Blocker | `endpoints.js`, `client.js`, repos |
| 6 | Bare `tsconfig.json` broke `@/*` imports | Blocker | `tsconfig.json` |
| 7 | Android `fetch(fileUri).blob()` uploaded `"File not found"` | Blocker | `client.js`, `package.json` |
| 8 | School logos not rendered; product thumb error stuck | High | `SchoolRow.jsx`, `PartnerSchoolsCard.jsx`, `ProductThumb.jsx` |
| 9 | Infinite `useEffect` refetch loop | High | `orders/index.jsx`, `exchanges/index.jsx` |
| 10 | `Keep as draft` overridden by Save button | High | `products/new.jsx` |
| 11 | `Toggle` label not tappable | Medium | `Toggle.jsx` |
| 12 | `DEMO` badges / `Reset Demo Data` / demo login shown in live mode | Medium | `TabHeaderCard.jsx`, `login.jsx`, screens |

---

## 4. Companion Backend Fixes Made (3 Small Items)

So ownership is 100% transparent, these 3 backend changes were also made to support the frontend cleanly:
1. **`backend/src/validators/imageUrl.ts`:** Allowed `http://localhost`, `127.0.0.1`, and `10.0.2.2` image URLs **only when `!isProduction`** so local Backblaze B2 proxy URLs work in dev (production stays strictly `https://`).
2. **`backend/src/services/productFormatters.ts`:** Added `inSet` and `sizes[].color` to `AdminProductDto` so reopening a product in the Admin App never resets **Mark as IN SET item** to `OFF` or loses variant colors on edit.
3. **`backend/tsconfig.json`:** Added `"typeRoots": ["./node_modules/@types"]` so parent Expo `@types/react` never leaks into backend builds.
