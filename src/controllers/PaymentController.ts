import type { NextFunction, Request, Response } from 'express';
import { BaseController } from './BaseController';
import type { PaymentService } from '../services/paymentService';
import type { VerifyPaymentInput } from '../validators/payment.schema';
import { AppError } from '../utils/AppError';

function getUserId(req: Request): string {
  const id = req.auth?.user.id;
  if (!id) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  return id;
}

export class PaymentController extends BaseController {
  constructor(private readonly paymentService: PaymentService) {
    super();
  }

  async verifyPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await this.paymentService.verifyPayment(
        getUserId(req),
        req.body as VerifyPaymentInput
      );
      this.handleSuccess(res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async webhook(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const rawBody = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.alloc(0);
      const signature = req.header('x-razorpay-signature');
      const eventId = req.header('x-razorpay-event-id');
      const result = await this.paymentService.handleWebhook(rawBody, signature, eventId);
      this.handleSuccess(res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }
}
