export type UserRole = 'customer' | 'staff' | 'admin';

export interface AuthUserSummary {
  id: string;
  name: string;
  username?: string | null;
  initials: string;
  role: UserRole;
  email?: string | null;
  phone?: string | null;
}

export interface AuthenticatedContext {
  user: AuthUserSummary;
  authSource: 'bearer' | 'cookie';
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthenticatedContext;
    }
  }
}

export {};
