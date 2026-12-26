# 01 — Root Cause Analysis: Why Product Listing Failed

> **Audience:** Frontend interns, backend developers, and reviewers.
> **Issue Reported:** When trying to list a product from the Vardhman Admin App against the real backend, the product did not save or appear on the customer website.

---

## Executive Summary

After pulling the latest Admin App (`3ee54e5`) and inspecting both the React Native source (`src/`, `app/`) and the Express/Zod backend (`backend/src/`), we found **six concrete bugs** blocking frontend-to-backend product listing. Five were in the Admin App data/store layer; one was in the backend's local-development image URL validator.

| # | Layer | File(s) | Exact Bug | Runtime Symptom | Fix Applied |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | App Stores | `src/store/useAppStore.js`, `src/store/useAuthStore.js` | Both stores were hardcoded to in-memory `src/demo/*` arrays and `demoAuthService`. | **Zero HTTP calls** ever left the app. Clicking Save only updated local RAM. | Converted both stores to dual mode driven by `EXPO_PUBLIC_USE_MOCK_DATA` (`false` = live API, `true` = demo preview). |
| **2** | Product Mapper | `src/data/mappers/productMapper.js` | `mapProductToApi` sent flat `{ price, mrp, stock, sizes }`, `classes: ""`, `schoolId: ""` (empty string), and display category labels (`"Shirts and tops"`). `mapProductFromApi` converted `size` to `Number()` and dropped `variantId`. | `POST /api/v1/admin/products` rejected with **`400 VALIDATION_ERROR`**; string sizes like `"M"` became `0`; edits/stock adjustments lost variant UUIDs. | Rewrote mapper to emit exact `createProductSchema` / `updateProductSchema` JSON (`variants[]`, `classLevels[]`, canonical category slug, `schoolId: null`, `inSet`, string `size`) and preserve `variantId` on reads. |
| **3** | School Mapper | `src/data/mappers/schoolMapper.js` | Sent `affiliationBoard` instead of `board`, `classes` instead of `classLevels`, and dropped `logoUrl`. | `POST /api/v1/admin/schools` rejected with **`400 VALIDATION_ERROR`**. | Rewrote mapper to use `board`, `classLevels[]` (`N`, `LKG`, `UKG`, `1`–`12`), `logoUrl`, `showInCustomerApp`, `location`, `address`, and `productCount`. |
| **4** | Repositories | `src/data/repositories/productsRepository.js`, `schoolsRepository.js` | `update()` used HTTP **`PUT`** instead of **`PATCH`**. | Updating a product or school returned **`404 NOT_FOUND`**. | Switched both update methods to **`PATCH`**. |
| **5** | API Client & Endpoints | `src/services/api/endpoints.js`, `client.js` | Missing routes (`uploads/presign`, `stock-adjustments`, `orders`, `exchanges`, `staff`, `refund`); no `refreshToken` storage or rotation; dropped `X-Total-Count` response header; no presigned image upload helper. | Images could not upload, sessions died after 15 min without refreshing, pagination totals were lost, and admin modules had no routes. | Added all missing canonical endpoints, `AUTH_REFRESH_TOKEN_KEY` in `expo-secure-store`, single-flight auto-refresh on `401`, `requestWithMeta()` (`X-Total-Count`), and `uploadImageAsset()`. |
| **6** | Backend Validator | `backend/src/validators/catalog.schema.ts`, `school.schema.ts`, `content.schema.ts` | Local `httpsUrlSchema` unconditionally required `protocol === 'https:'`. | Local Backblaze B2 proxy URLs (`http://localhost:4000/api/v1/uploads/files/...`) failed with **`400 "Image URL must be a valid https:// URL"`**. | Added shared `backend/src/validators/imageUrl.ts`: strictly **`https://`** in production; also permits `http://localhost`, `http://127.0.0.1`, and `http://10.0.2.2` only when `!isProduction`. |

---

## Before vs. After Payload Comparison

### Creating a Product (`POST /api/v1/admin/products`)

**Before (rejected with `400 VALIDATION_ERROR`):**

```json
{
  "name": "White Half Sleeve Shirt",
  "schoolId": "",
  "classes": "",
  "price": 499,
  "mrp": 599,
  "stock": 20,
  "category": "Shirts and tops",
  "gender": "Boys",
  "draft": false,
  "sizes": [
    { "size": 28, "stock": 10 },
    { "size": 30, "stock": 6 }
  ]
}
```

Why the backend rejected it:
- `schoolId: ""` fails `z.string().uuid().nullable()` (must be a UUID or `null`).
- `category: "Shirts and tops"` fails the slug regex `/^[a-z0-9]+(?:-[a-z0-9]+)*$/` (must be `"shirts"`).
- `variants` array is missing (backend requires at least 1 variant with `price <= mrp` and string `size`).
- `classes` is ignored; backend expects `classLevels: ["N", "LKG", "1", "2"]`.
- `http://localhost:4000/api/v1/uploads/files/products/<uuid>.png` failed the unconditional `https:` check in dev.

**After (accepted with `201 Created`):**

```json
{
  "name": "White Half Sleeve Shirt",
  "schoolId": "8f2b1c10-...-uuid",
  "category": "shirts",
  "gender": "Boys",
  "description": "Formal poly-cotton uniform shirt.",
  "classLevels": ["N", "LKG", "1", "2"],
  "draft": false,
  "inSet": true,
  "photos": [
    "http://localhost:4000/api/v1/uploads/files/products/c1234567-...-uuid.png"
  ],
  "variants": [
    { "size": "28", "sizeSortOrder": 0, "color": "White", "price": 499, "mrp": 599, "stock": 10 },
    { "size": "30", "sizeSortOrder": 1, "color": "White", "price": 499, "mrp": 599, "stock": 6 },
    { "size": "M",  "sizeSortOrder": 2, "color": "White", "price": 499, "mrp": 599, "stock": 4 }
  ]
}
```

### Creating a School (`POST /api/v1/admin/schools`)

**Before (rejected):**
```json
{
  "name": "Greenfield Public School",
  "affiliationBoard": "CBSE",
  "classes": ["Nursery", "Class 1"]
}
```

**After (accepted with `201 Created`):**
```json
{
  "name": "Greenfield Public School",
  "shortName": "GPS",
  "board": "CBSE",
  "classLevels": ["N", "1"],
  "address": "Sector 1, Test Nagar",
  "location": "Ludhiana",
  "logoUrl": "http://localhost:4000/api/v1/uploads/files/schools/a1234567-...-uuid.png",
  "showInCustomerApp": true
}
```

---

## Security & Isolation Note

- **Production image URLs stay strictly `https://`:** `isAllowedImageUrl(url, isProduction=true)` rejects ALL `http://` URLs (including `localhost` and `127.0.0.1`), all private LAN IPs (`http://192.168.*`), and all non-HTTP schemes (`javascript:`, `data:`, `file:`).
- **`backend/tsconfig.json` isolation:** Added `"typeRoots": ["./node_modules/@types"]` so parent Expo/React Native `@types/react` packages never leak into the Node/Express TypeScript compilation.
