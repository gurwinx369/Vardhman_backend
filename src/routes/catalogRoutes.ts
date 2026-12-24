import { Router, type RequestHandler } from 'express';
import type { CatalogController } from '../controllers/CatalogController';
import { requireRole } from '../middleware/roleMiddleware';
import { validateMiddleware } from '../middleware/validateMiddleware';
import { asyncErrorWrapper } from '../utils/asyncErrorWrapper';
import {
  adminProductListQuerySchema,
  categoryIdParamSchema,
  createCategorySchema,
  createProductSchema,
  productIdParamSchema,
  publicProductListQuerySchema,
  recommendedQuerySchema,
  updateCategorySchema,
  updateProductSchema,
} from '../validators/catalog.schema';

export function createPublicCategoryRoutes(catalogController: CatalogController): Router {
  const router = Router();
  router.get(
    '/',
    asyncErrorWrapper((req, res, next) => catalogController.listPublicCategories(req, res, next))
  );
  return router;
}

export function createPublicProductRoutes(catalogController: CatalogController): Router {
  const router = Router();

  router.get(
    '/',
    validateMiddleware({ query: publicProductListQuerySchema }),
    asyncErrorWrapper((req, res, next) => catalogController.listPublicProducts(req, res, next))
  );

  // Register /recommended BEFORE /:id so it never hits UUID validation
  router.get(
    '/recommended',
    validateMiddleware({ query: recommendedQuerySchema }),
    asyncErrorWrapper((req, res, next) => catalogController.listRecommendedProducts(req, res, next))
  );

  router.get(
    '/:id',
    validateMiddleware({ params: productIdParamSchema }),
    asyncErrorWrapper((req, res, next) => catalogController.getPublicProductById(req, res, next))
  );

  return router;
}

export function createAdminCategoryRoutes(
  catalogController: CatalogController,
  authMiddleware: RequestHandler
): Router {
  const router = Router();
  const guard = [authMiddleware, requireRole('staff', 'admin')];

  router.get(
    '/',
    ...guard,
    asyncErrorWrapper((req, res, next) => catalogController.listAdminCategories(req, res, next))
  );

  router.post(
    '/',
    ...guard,
    validateMiddleware({ body: createCategorySchema }),
    asyncErrorWrapper((req, res, next) => catalogController.createCategory(req, res, next))
  );

  router.patch(
    '/:id',
    ...guard,
    validateMiddleware({ params: categoryIdParamSchema, body: updateCategorySchema }),
    asyncErrorWrapper((req, res, next) => catalogController.updateCategory(req, res, next))
  );

  return router;
}

export function createAdminProductRoutes(
  catalogController: CatalogController,
  authMiddleware: RequestHandler
): Router {
  const router = Router();
  const guard = [authMiddleware, requireRole('staff', 'admin')];

  router.get(
    '/',
    ...guard,
    validateMiddleware({ query: adminProductListQuerySchema }),
    asyncErrorWrapper((req, res, next) => catalogController.listAdminProducts(req, res, next))
  );

  router.post(
    '/',
    ...guard,
    validateMiddleware({ body: createProductSchema }),
    asyncErrorWrapper((req, res, next) => catalogController.createProduct(req, res, next))
  );

  router.get(
    '/:id',
    ...guard,
    validateMiddleware({ params: productIdParamSchema }),
    asyncErrorWrapper((req, res, next) => catalogController.getAdminProductById(req, res, next))
  );

  router.patch(
    '/:id',
    ...guard,
    validateMiddleware({ params: productIdParamSchema, body: updateProductSchema }),
    asyncErrorWrapper((req, res, next) => catalogController.updateProduct(req, res, next))
  );

  router.delete(
    '/:id',
    ...guard,
    validateMiddleware({ params: productIdParamSchema }),
    asyncErrorWrapper((req, res, next) => catalogController.removeProduct(req, res, next))
  );

  return router;
}
