import type { NextFunction, Request, Response } from 'express';
import { BaseController } from './BaseController';
import type { UploadService } from '../services/uploadService';
import type { PresignUploadInput } from '../validators/upload.schema';
import { AppError } from '../utils/AppError';

export class UploadController extends BaseController {
  constructor(private readonly uploadService: UploadService) {
    super();
  }

  async presign(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.auth?.user.id;
      if (!userId) {
        return next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
      }
      const input = req.body as PresignUploadInput;
      const result = await this.uploadService.presignUpload(input, userId);
      this.handleSuccess(res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async getFile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const folder = (res.locals.validated?.params?.folder ?? req.params.folder) as string;
      const filename = (res.locals.validated?.params?.filename ?? req.params.filename) as string;
      const file = await this.uploadService.getPublicImage(folder, filename);
      res.setHeader('Content-Type', file.contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Content-Length', String(file.body.length));
      res.status(200).end(file.body);
    } catch (err) {
      this.handleError(err, next);
    }
  }
}
