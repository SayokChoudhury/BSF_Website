import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { REQUIRED_PERMISSIONS_METADATA_KEY } from '../decorators/require-permissions.decorator.js';
import type { AuthenticatedRequest } from './auth.guard.js';

/**
 * Evaluates @RequirePermissions(...) metadata against the server-resolved RBAC permissions
 * attached to `req.user` by AuthGuard, returning 403 Forbidden on insufficient privilege.
 */
@Injectable()
export class RbacPermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredPermissions = this.reflector.getAllAndOverride<
      string[] | undefined
    >(REQUIRED_PERMISSIONS_METADATA_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredPermissions || requiredPermissions.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.user) {
      throw new UnauthorizedException('Authentication required.');
    }

    const grantedPermissions = new Set(request.user.permissions);
    const hasAllPermissions = requiredPermissions.every((code) =>
      grantedPermissions.has(code),
    );

    if (!hasAllPermissions) {
      throw new ForbiddenException(
        'You do not have permission to perform this action.',
      );
    }

    return true;
  }
}
