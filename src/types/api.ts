export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'PAYMENT_VERIFICATION_FAILED'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'OUT_OF_STOCK'
  | 'INVALID_STATUS_TRANSITION'
  | 'COUPON_INVALID'
  | 'PINCODE_NOT_SERVICEABLE'
  | 'CONFLICT'
  | 'SERVICE_UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

export interface ErrorDetail {
  field?: string;
  message: string;
}

export interface ErrorResponseBody {
  code: ErrorCode;
  message: string;
  details: ErrorDetail[];
}

export interface PaginationParams {
  page: number;
  limit: number;
  skip: number;
}
