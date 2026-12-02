import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  type AuthenticatedUserView,
  extractCookieFromRequest,
  SESSION_COOKIE_NAME,
} from '../../modules/auth/auth.schemas.js';
import { AuthService } from '../../modules/auth/auth.service.js';

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUserView;
  sessionId?: string;
}

/**
 * Validates the HttpOnly session cookie against active `auth_sessions` in PostgreSQL
 * and attaches the resolved administrator profile, roles, and permission codes to `req.user`.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const rawToken = extractCookieFromRequest(request, SESSION_COOKIE_NAME);

    if (!rawToken) {
      throw new UnauthorizedException('Authentication required.');
    }

    const sessionContext = await this.authService.resolveSession(rawToken);
    request.user = sessionContext.user;
    request.sessionId = sessionContext.sessionId;
    return true;
  }
}
