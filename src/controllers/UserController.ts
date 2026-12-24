import type { NextFunction, Request, Response } from 'express';
import { BaseController } from './BaseController';
import type { UserService } from '../services/userService';
import type {
  AddressBodyInput,
  SaveCartInput,
  SaveWishlistInput,
  UpdateProfileInput,
} from '../validators/user.schema';
import { AppError } from '../utils/AppError';

function getUserId(req: Request): string {
  const id = req.auth?.user.id;
  if (!id) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  return id;
}

export class UserController extends BaseController {
  constructor(private readonly userService: UserService) {
    super();
  }

  async getProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      this.handleSuccess(res, await this.userService.getProfile(getUserId(req)), 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async updateProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await this.userService.updateProfile(
        getUserId(req),
        req.body as UpdateProfileInput
      );
      this.handleSuccess(res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async listAddresses(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      this.handleSuccess(res, await this.userService.listAddresses(getUserId(req)), 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async createAddress(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const created = await this.userService.createAddress(
        getUserId(req),
        req.body as AddressBodyInput
      );
      this.handleSuccess(res, created, 201);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async updateAddress(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const addressId = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const updated = await this.userService.updateAddress(
        getUserId(req),
        addressId,
        req.body as AddressBodyInput
      );
      this.handleSuccess(res, updated, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async deleteAddress(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const addressId = (res.locals.validated?.params?.id ?? req.params.id) as string;
      await this.userService.deleteAddress(getUserId(req), addressId);
      res.status(204).send();
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async getCart(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      this.handleSuccess(res, await this.userService.getCart(getUserId(req)), 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async saveCart(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const cart = await this.userService.saveCart(getUserId(req), req.body as SaveCartInput);
      this.handleSuccess(res, cart, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async getWishlist(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      this.handleSuccess(res, await this.userService.getWishlist(getUserId(req)), 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async replaceWishlist(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const items = await this.userService.replaceWishlist(
        getUserId(req),
        req.body as SaveWishlistInput
      );
      this.handleSuccess(res, items, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }
}
