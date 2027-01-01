import { Router, type RequestHandler } from 'express';
import type { UploadController } from '../controllers/UploadController';
import { requireRole } from '../middleware/roleMiddleware';
import { validateMiddleware } from '../middleware/validateMiddleware';
import { createUploadRateLimiter } from '../middleware/rateLimitMiddleware';
import {
  presignUploadSchema,
  uploadFileParamsSchema,
  uploadFileQuerySchema,
} from '../validators/upload.schema';
import { asyncErrorWrapper } from '../utils/asyncErrorWrapper';

export interface UploadRouteOptions {
  uploadController: UploadController;
  authMiddleware: RequestHandler;
  isTest: boolean;
}

export function createUploadRoutes(options: UploadRouteOptions): Router {
  const { uploadController, authMiddleware, isTest } = options;
  const router = Router();
  const limiter = createUploadRateLimiter(isTest);

  router.post(
    '/presign',
    authMiddleware,
    requireRole('staff', 'admin'),
    limiter,
    validateMiddleware({ body: presignUploadSchema }),
    asyncErrorWrapper((req, res, next) => uploadController.presign(req, res, next))
  );

  return router;
}

export function createPublicUploadRoutes(uploadController: UploadController): Router {
  const router = Router();
  router.get(
    '/files/:folder/:filename',
    validateMiddleware({ params: uploadFileParamsSchema, query: uploadFileQuerySchema }),
    asyncErrorWrapper((req, res, next) => uploadController.getFile(req, res, next))
  );
  return router;
}
