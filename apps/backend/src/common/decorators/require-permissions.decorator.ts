import { SetMetadata } from '@nestjs/common';

export const REQUIRED_PERMISSIONS_METADATA_KEY = 'bsf:required_permissions';
export const REQUIRED_ANY_PERMISSIONS_METADATA_KEY =
  'bsf:required_any_permissions';

/**
 * Declares one or more RBAC permission codes ALL required to access a controller or handler.
 * Enforced by RbacPermissionsGuard against permissions loaded from the database.
 */
export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(REQUIRED_PERMISSIONS_METADATA_KEY, permissions);

/**
 * Declares RBAC permission codes where holding AT LEAST ONE grants access.
 */
export const RequireAnyPermission = (...permissions: string[]) =>
  SetMetadata(REQUIRED_ANY_PERMISSIONS_METADATA_KEY, permissions);
