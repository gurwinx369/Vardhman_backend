import { Router, type RequestHandler } from 'express';
import type { ContentController } from '../controllers/ContentController';
import { requireRole } from '../middleware/roleMiddleware';
import { validateMiddleware } from '../middleware/validateMiddleware';
import { asyncErrorWrapper } from '../utils/asyncErrorWrapper';
import {
  adminListQuerySchema,
  contentIdParamSchema,
  createBannerSchema,
  createBundleSchema,
  createCouponSchema,
  updateBannerSchema,
  updateBundleSchema,
  updateCouponSchema,
  updateSettingsSchema,
} from '../validators/content.schema';

export function createPublicContentRoutes(controller: ContentController): Router {
  const router = Router();
  router.get('/banners', asyncErrorWrapper((req, res, next) => controller.listPublicBanners(req, res, next)));
  router.get('/bundles', asyncErrorWrapper((req, res, next) => controller.listPublicBundles(req, res, next)));
  router.get('/settings', asyncErrorWrapper((req, res, next) => controller.getPublicSettings(req, res, next)));
  return router;
}

export function createAdminContentRoutes(
  controller: ContentController,
  authMiddleware: RequestHandler
): Router {
  const router = Router();
  const guard = [authMiddleware, requireRole('staff', 'admin')];

  // Coupons
  router.get('/coupons', ...guard, validateMiddleware({ query: adminListQuerySchema }), asyncErrorWrapper((req, res, next) => controller.listCoupons(req, res, next)));
  router.post('/coupons', ...guard, validateMiddleware({ body: createCouponSchema }), asyncErrorWrapper((req, res, next) => controller.createCoupon(req, res, next)));
  router.patch('/coupons/:id', ...guard, validateMiddleware({ params: contentIdParamSchema, body: updateCouponSchema }), asyncErrorWrapper((req, res, next) => controller.updateCoupon(req, res, next)));

  // Bundles
  router.get('/bundles', ...guard, validateMiddleware({ query: adminListQuerySchema }), asyncErrorWrapper((req, res, next) => controller.listAdminBundles(req, res, next)));
  router.post('/bundles', ...guard, validateMiddleware({ body: createBundleSchema }), asyncErrorWrapper((req, res, next) => controller.createBundle(req, res, next)));
  router.patch('/bundles/:id', ...guard, validateMiddleware({ params: contentIdParamSchema, body: updateBundleSchema }), asyncErrorWrapper((req, res, next) => controller.updateBundle(req, res, next)));

  // Banners
  router.get('/banners', ...guard, asyncErrorWrapper((req, res, next) => controller.listAdminBanners(req, res, next)));
  router.post('/banners', ...guard, validateMiddleware({ body: createBannerSchema }), asyncErrorWrapper((req, res, next) => controller.createBanner(req, res, next)));
  router.patch('/banners/:id', ...guard, validateMiddleware({ params: contentIdParamSchema, body: updateBannerSchema }), asyncErrorWrapper((req, res, next) => controller.updateBanner(req, res, next)));

  // Settings
  router.get('/settings', ...guard, asyncErrorWrapper((req, res, next) => controller.getAdminSettings(req, res, next)));
  router.patch('/settings', ...guard, validateMiddleware({ body: updateSettingsSchema }), asyncErrorWrapper((req, res, next) => controller.updateSettings(req, res, next)));

  return router;
}
