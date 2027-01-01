import type { NextFunction, Request, Response } from 'express';
import { BaseController } from './BaseController';
import type { UploadService } from '../services/uploadService';
import type { AllowedImageWidth, PresignUploadInput } from '../validators/upload.schema';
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
      const width = res.locals.validated?.query?.w as AllowedImageWidth | undefined;
      const accept = typeof req.headers.accept === 'string' ? req.headers.accept : undefined;

      const file = await this.uploadService.getPublicImage(folder, filename, { width, accept });
      res.setHeader('ETag', file.etag);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      if (width !== undefined) {
        res.setHeader('Vary', 'Accept');
      }

      const ifNoneMatch = req.headers['if-none-match'];
      if (ifNoneMatch === file.etag || ifNoneMatch === '*') {
        res.status(304).end();
        return;
      }

      res.setHeader('Content-Type', file.contentType);
      res.setHeader('Content-Length', String(file.body.length));
      res.status(200).end(file.body);
    } catch (err) {
      this.handleError(err, next);
    }
  }
}
