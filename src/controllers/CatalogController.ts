import type { NextFunction, Request, Response } from 'express';
import { BaseController } from './BaseController';
import type { CatalogService } from '../services/catalogService';
import type {
  AdminProductListQuery,
  CreateCategoryInput,
  CreateProductInput,
  PublicProductListQuery,
  UpdateCategoryInput,
  UpdateProductInput,
} from '../validators/catalog.schema';

export class CatalogController extends BaseController {
  constructor(private readonly catalogService: CatalogService) {
    super();
  }

  async listPublicCategories(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const items = await this.catalogService.listPublicCategories();
      this.handleSuccess(res, items, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async listAdminCategories(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const items = await this.catalogService.listAdminCategories();
      this.handleSuccess(res, items, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async createCategory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const created = await this.catalogService.createCategory(req.body as CreateCategoryInput);
      this.handleSuccess(res, created, 201);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async updateCategory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const updated = await this.catalogService.updateCategory(id, req.body as UpdateCategoryInput);
      this.handleSuccess(res, updated, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async listPublicProducts(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = (res.locals.validated?.query ?? {}) as PublicProductListQuery;
      const { items, total } = await this.catalogService.listPublicProducts(query);
      this.handleList(res, items, total, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async listRecommendedProducts(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const limit = (res.locals.validated?.query?.limit ?? 8) as number;
      const items = await this.catalogService.listRecommendedProducts(limit);
      this.handleSuccess(res, items, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async getPublicProductById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const product = await this.catalogService.getPublicProductById(id);
      this.handleSuccess(res, product, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async listAdminProducts(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = (res.locals.validated?.query ?? {}) as AdminProductListQuery;
      const { items, total } = await this.catalogService.listAdminProducts(query);
      this.handleList(res, items, total, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async getAdminProductById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const product = await this.catalogService.getAdminProductById(id);
      this.handleSuccess(res, product, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async createProduct(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const product = await this.catalogService.createProduct(req.body as CreateProductInput);
      this.handleSuccess(res, product, 201);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async updateProduct(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const product = await this.catalogService.updateProduct(
        id,
        req.body as UpdateProductInput,
        req.auth?.user.id
      );
      this.handleSuccess(res, product, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async removeProduct(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      await this.catalogService.removeProduct(id);
      res.status(204).send();
    } catch (err) {
      this.handleError(err, next);
    }
  }
}
