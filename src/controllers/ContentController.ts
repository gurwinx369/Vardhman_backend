import type { NextFunction, Request, Response } from 'express';
import { BaseController } from './BaseController';
import type { ContentService } from '../services/contentService';
import type {
  CreateBannerInput,
  CreateBundleInput,
  CreateCouponInput,
  UpdateBannerInput,
  UpdateBundleInput,
  UpdateCouponInput,
  UpdateSettingsInput,
} from '../validators/content.schema';

export class ContentController extends BaseController {
  constructor(private readonly contentService: ContentService) {
    super();
  }

  async listPublicBanners(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      this.handleSuccess(res, await this.contentService.listPublicBanners(), 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async listPublicBundles(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      this.handleSuccess(res, await this.contentService.listPublicBundles(), 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async getPublicSettings(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      this.handleSuccess(res, await this.contentService.getPublicSettings(), 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async listCoupons(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const q = res.locals.validated?.query as { page?: number; limit?: number } | undefined;
      const { items, total } = await this.contentService.listCoupons(q?.page, q?.limit);
      this.handleList(res, items, total, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async createCoupon(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      this.handleSuccess(res, await this.contentService.createCoupon(req.body as CreateCouponInput), 201);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async updateCoupon(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      this.handleSuccess(res, await this.contentService.updateCoupon(id, req.body as UpdateCouponInput), 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async listAdminBundles(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const q = res.locals.validated?.query as { page?: number; limit?: number } | undefined;
      const { items, total } = await this.contentService.listAdminBundles(q?.page, q?.limit);
      this.handleList(res, items, total, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async createBundle(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      this.handleSuccess(res, await this.contentService.createBundle(req.body as CreateBundleInput), 201);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async updateBundle(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      this.handleSuccess(res, await this.contentService.updateBundle(id, req.body as UpdateBundleInput), 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async listAdminBanners(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      this.handleSuccess(res, await this.contentService.listAdminBanners(), 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async createBanner(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      this.handleSuccess(res, await this.contentService.createBanner(req.body as CreateBannerInput), 201);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async updateBanner(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      this.handleSuccess(res, await this.contentService.updateBanner(id, req.body as UpdateBannerInput), 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async getAdminSettings(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      this.handleSuccess(res, await this.contentService.getAdminSettings(), 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async updateSettings(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      this.handleSuccess(res, await this.contentService.updateSettings(req.body as UpdateSettingsInput), 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }
}
