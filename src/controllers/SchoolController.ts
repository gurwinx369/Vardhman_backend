import type { NextFunction, Request, Response } from 'express';
import { BaseController } from './BaseController';
import type { SchoolService } from '../services/schoolService';
import type {
  AdminSchoolListQuery,
  CreateSchoolInput,
  PublicSchoolListQuery,
  UpdateSchoolInput,
} from '../validators/school.schema';

export class SchoolController extends BaseController {
  constructor(private readonly schoolService: SchoolService) {
    super();
  }

  async listPublic(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = (res.locals.validated?.query ?? {}) as PublicSchoolListQuery;
      const { items, total } = await this.schoolService.listPublic(query);
      this.handleList(res, items, total, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async getPublicBySlug(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const slug = (res.locals.validated?.params?.slug ?? req.params.slug) as string;
      const school = await this.schoolService.getPublicBySlug(slug);
      this.handleSuccess(res, school, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async listAdmin(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = (res.locals.validated?.query ?? {}) as AdminSchoolListQuery;
      const { items, total } = await this.schoolService.listAdmin(query);
      this.handleList(res, items, total, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async getAdminById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const school = await this.schoolService.getAdminById(id);
      this.handleSuccess(res, school, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async create(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const input = req.body as CreateSchoolInput;
      const school = await this.schoolService.create(input);
      this.handleSuccess(res, school, 201);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async update(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const input = req.body as UpdateSchoolInput;
      const school = await this.schoolService.update(id, input);
      this.handleSuccess(res, school, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async remove(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      await this.schoolService.remove(id);
      res.status(204).send();
    } catch (err) {
      this.handleError(err, next);
    }
  }
}
