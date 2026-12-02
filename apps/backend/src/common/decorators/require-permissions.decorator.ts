import { SetMetadata } from '@nestjs/common';

export const REQUIRED_PERMISSIONS_METADATA_KEY = 'bsf:required_permissions';

/**
 * Declares one or more RBAC permission codes required to access a controller or handler.
 * Enforced by RbacPermissionsGuard against permissions loaded from the database.
 */
export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(REQUIRED_PERMISSIONS_METADATA_KEY, permissions);
