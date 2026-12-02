import { SetMetadata } from '@nestjs/common';

export const AUDIT_ACTION_METADATA_KEY = 'bsf:audit_action';

export interface AuditActionMetadata {
  action: string;
  resourceType: string;
}

/**
 * Marks a controller handler for automatic immutable audit logging on success.
 */
export const AuditAction = (action: string, resourceType: string) =>
  SetMetadata(AUDIT_ACTION_METADATA_KEY, {
    action,
    resourceType,
  } satisfies AuditActionMetadata);
