import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AuthenticatedUserView } from '../../modules/auth/auth.schemas.js';
import type { AuthenticatedRequest } from '../guards/auth.guard.js';

/**
 * Extracts the authenticated administrator attached to the request by AuthGuard.
 */
export const CurrentUser = createParamDecorator(
  (
    data: keyof AuthenticatedUserView | undefined,
    ctx: ExecutionContext,
  ): AuthenticatedUserView | AuthenticatedUserView[keyof AuthenticatedUserView] | undefined => {
    const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.user) {
      return undefined;
    }
    return data ? request.user[data] : request.user;
  },
);
