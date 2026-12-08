import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  REQUIRED_ANY_PERMISSIONS_METADATA_KEY,
  REQUIRED_PERMISSIONS_METADATA_KEY,
} from '../decorators/require-permissions.decorator.js';
import type { AuthenticatedRequest } from './auth.guard.js';

/**
 * Evaluates @RequirePermissions(...) (all required) and @RequireAnyPermission(...)
 * (at least one required) against server-resolved RBAC permissions on `req.user`.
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
    const requiredAnyPermissions = this.reflector.getAllAndOverride<
      string[] | undefined
    >(REQUIRED_ANY_PERMISSIONS_METADATA_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const hasAllConstraint =
      Boolean(requiredPermissions && requiredPermissions.length > 0);
    const hasAnyConstraint =
      Boolean(requiredAnyPermissions && requiredAnyPermissions.length > 0);

    if (!hasAllConstraint && !hasAnyConstraint) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.user) {
      throw new UnauthorizedException('Authentication required.');
    }

    const grantedPermissions = new Set(request.user.permissions);
    const satisfiesAll =
      !requiredPermissions ||
      requiredPermissions.every((code) => grantedPermissions.has(code));
    const satisfiesAny =
      !requiredAnyPermissions ||
      requiredAnyPermissions.length === 0 ||
      requiredAnyPermissions.some((code) => grantedPermissions.has(code));

    if (!satisfiesAll || !satisfiesAny) {
      throw new ForbiddenException(
        'You do not have permission to perform this action.',
      );
    }

    return true;
  }
}
