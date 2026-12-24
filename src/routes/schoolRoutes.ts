import { Router, type RequestHandler } from 'express';
import type { SchoolController } from '../controllers/SchoolController';
import { requireRole } from '../middleware/roleMiddleware';
import { validateMiddleware } from '../middleware/validateMiddleware';
import { asyncErrorWrapper } from '../utils/asyncErrorWrapper';
import {
  adminSchoolListQuerySchema,
  createSchoolSchema,
  publicSchoolListQuerySchema,
  schoolIdParamSchema,
  schoolSlugParamSchema,
  updateSchoolSchema,
} from '../validators/school.schema';

export function createPublicSchoolRoutes(schoolController: SchoolController): Router {
  const router = Router();

  router.get(
    '/',
    validateMiddleware({ query: publicSchoolListQuerySchema }),
    asyncErrorWrapper((req, res, next) => schoolController.listPublic(req, res, next))
  );

  router.get(
    '/:slug',
    validateMiddleware({ params: schoolSlugParamSchema }),
    asyncErrorWrapper((req, res, next) => schoolController.getPublicBySlug(req, res, next))
  );

  return router;
}

export function createAdminSchoolRoutes(
  schoolController: SchoolController,
  authMiddleware: RequestHandler
): Router {
  const router = Router();
  const guard = [authMiddleware, requireRole('staff', 'admin')];

  router.get(
    '/',
    ...guard,
    validateMiddleware({ query: adminSchoolListQuerySchema }),
    asyncErrorWrapper((req, res, next) => schoolController.listAdmin(req, res, next))
  );

  router.post(
    '/',
    ...guard,
    validateMiddleware({ body: createSchoolSchema }),
    asyncErrorWrapper((req, res, next) => schoolController.create(req, res, next))
  );

  router.get(
    '/:id',
    ...guard,
    validateMiddleware({ params: schoolIdParamSchema }),
    asyncErrorWrapper((req, res, next) => schoolController.getAdminById(req, res, next))
  );

  router.patch(
    '/:id',
    ...guard,
    validateMiddleware({ params: schoolIdParamSchema, body: updateSchoolSchema }),
    asyncErrorWrapper((req, res, next) => schoolController.update(req, res, next))
  );

  router.delete(
    '/:id',
    ...guard,
    validateMiddleware({ params: schoolIdParamSchema }),
    asyncErrorWrapper((req, res, next) => schoolController.remove(req, res, next))
  );

  return router;
}
