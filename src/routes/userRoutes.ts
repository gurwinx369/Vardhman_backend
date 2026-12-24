import { Router, type RequestHandler } from 'express';
import type { UserController } from '../controllers/UserController';
import { validateMiddleware } from '../middleware/validateMiddleware';
import { asyncErrorWrapper } from '../utils/asyncErrorWrapper';
import {
  addressBodySchema,
  addressIdParamSchema,
  saveCartSchema,
  saveWishlistSchema,
  updateProfileSchema,
} from '../validators/user.schema';

export function createUserRoutes(
  userController: UserController,
  authMiddleware: RequestHandler
): Router {
  const router = Router();

  router.get(
    '/profile',
    authMiddleware,
    asyncErrorWrapper((req, res, next) => userController.getProfile(req, res, next))
  );

  router.put(
    '/profile',
    authMiddleware,
    validateMiddleware({ body: updateProfileSchema }),
    asyncErrorWrapper((req, res, next) => userController.updateProfile(req, res, next))
  );

  router.get(
    '/addresses',
    authMiddleware,
    asyncErrorWrapper((req, res, next) => userController.listAddresses(req, res, next))
  );

  router.post(
    '/addresses',
    authMiddleware,
    validateMiddleware({ body: addressBodySchema }),
    asyncErrorWrapper((req, res, next) => userController.createAddress(req, res, next))
  );

  router.put(
    '/addresses/:id',
    authMiddleware,
    validateMiddleware({ params: addressIdParamSchema, body: addressBodySchema }),
    asyncErrorWrapper((req, res, next) => userController.updateAddress(req, res, next))
  );

  router.delete(
    '/addresses/:id',
    authMiddleware,
    validateMiddleware({ params: addressIdParamSchema }),
    asyncErrorWrapper((req, res, next) => userController.deleteAddress(req, res, next))
  );

  router.get(
    '/cart',
    authMiddleware,
    asyncErrorWrapper((req, res, next) => userController.getCart(req, res, next))
  );

  router.put(
    '/cart',
    authMiddleware,
    validateMiddleware({ body: saveCartSchema }),
    asyncErrorWrapper((req, res, next) => userController.saveCart(req, res, next))
  );

  router.get(
    '/wishlist',
    authMiddleware,
    asyncErrorWrapper((req, res, next) => userController.getWishlist(req, res, next))
  );

  router.put(
    '/wishlist',
    authMiddleware,
    validateMiddleware({ body: saveWishlistSchema }),
    asyncErrorWrapper((req, res, next) => userController.replaceWishlist(req, res, next))
  );

  return router;
}
