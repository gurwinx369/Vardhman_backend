import type { NextFunction, Request, Response } from 'express';
import { BaseController } from './BaseController';
import type { AuthService, SessionIssuedResult } from '../services/authService';
import {
  clearAuthCookies,
  REFRESH_COOKIE_NAME,
  setAuthCookies,
  type CookieSettings,
} from '../utils/cookies';

function isWebClient(req: Request): boolean {
  return req.header('x-client-type')?.toLowerCase() === 'web';
}

export class AuthController extends BaseController {
  constructor(
    private readonly authService: AuthService,
    private readonly cookieSettings: CookieSettings
  ) {
    super();
  }

  private sendSession(
    req: Request,
    res: Response,
    result: SessionIssuedResult,
    statusCode = 200
  ): void {
    if (isWebClient(req)) {
      const csrfToken = setAuthCookies(
        res,
        result.accessToken,
        result.refreshToken,
        this.cookieSettings
      );
      this.handleSuccess(res, { user: result.user, csrfToken }, statusCode);
      return;
    }

    // Mobile / Bearer clients
    this.handleSuccess(
      res,
      {
        token: result.accessToken,
        refreshToken: result.refreshToken,
        user: {
          id: result.user.id,
          name: result.user.name,
          username: result.user.username ?? null,
          initials: result.user.initials,
          role: result.user.role,
          ...(result.user.email ? { email: result.user.email } : {}),
          ...(result.user.phone ? { phone: result.user.phone } : {}),
        },
      },
      statusCode
    );
  }

  async requestOtp(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { phone } = req.body as { phone: string };
      const result = await this.authService.requestOtp(phone);
      this.handleSuccess(res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async verifyOtp(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { phone, code, name } = req.body as { phone: string; code: string; name?: string };
      const result = await this.authService.verifyOtp(phone, code, name);
      this.sendSession(req, res, result);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async login(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { username, password } = req.body as { username: string; password: string };
      const result = await this.authService.loginWithPassword(username, password);
      this.sendSession(req, res, result);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async registerCustomer(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const body = req.body as { name: string; email: string; password: string; phone?: string };
      const result = await this.authService.registerCustomer(body);
      this.sendSession(req, res, result, 201);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async loginCustomer(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { email, password } = req.body as { email: string; password: string };
      const result = await this.authService.loginCustomer(email, password);
      this.sendSession(req, res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async loginWithGoogle(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { idToken } = req.body as { idToken: string };
      const result = await this.authService.loginWithGoogle(idToken);
      this.sendSession(req, res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async refresh(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const bodyToken = (req.body as { refreshToken?: string } | undefined)?.refreshToken;
      const cookieToken =
        typeof req.cookies?.[REFRESH_COOKIE_NAME] === 'string'
          ? req.cookies[REFRESH_COOKIE_NAME]
          : undefined;
      const rawToken = bodyToken || cookieToken || '';

      const result = await this.authService.refreshSession(rawToken);
      if (!bodyToken && cookieToken) {
        const csrfToken = setAuthCookies(
          res,
          result.accessToken,
          result.refreshToken,
          this.cookieSettings
        );
        this.handleSuccess(res, { user: result.user, csrfToken }, 200);
        return;
      }

      this.sendSession(req, res, result);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async logout(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const bodyToken = (req.body as { refreshToken?: string } | undefined)?.refreshToken;
      const cookieToken =
        typeof req.cookies?.[REFRESH_COOKIE_NAME] === 'string'
          ? req.cookies[REFRESH_COOKIE_NAME]
          : undefined;

      await this.authService.logout(bodyToken || cookieToken);
      clearAuthCookies(res, this.cookieSettings.isProduction);
      res.status(204).send();
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async me(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      this.handleSuccess(res, req.auth?.user, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async forgotPassword(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { email } = req.body as { email: string };
      const result = await this.authService.forgotPassword(email);
      this.handleSuccess(res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async resetPassword(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { token, newPassword } = req.body as { token: string; newPassword: string };
      const result = await this.authService.resetPassword(token, newPassword);
      this.handleSuccess(res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }
}
