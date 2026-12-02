import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { AuthGuard } from '../../common/guards/auth.guard.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { RbacPermissionsGuard } from '../../common/guards/rbac.guard.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import {
  type ListAuditLogsQueryInput,
  listAuditLogsQuerySchema,
} from './audit-logs.schemas.js';
import { AuditLogsService } from './audit-logs.service.js';

@ApiTags('Admin Audit Logs')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/audit-logs')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class AuditLogsController {
  constructor(private readonly auditLogsService: AuditLogsService) {}

  @Get()
  @RequirePermissions('audit:read')
  @ApiOperation({
    summary: 'List immutable administrative audit logs (paginated & filterable)',
  })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'actorId', required: false })
  @ApiQuery({ name: 'action', required: false, example: 'ADMIN_USER_CREATED' })
  @ApiQuery({ name: 'resourceType', required: false, example: 'ADMIN_USER' })
  @ApiQuery({ name: 'from', required: false, example: '2026-12-01' })
  @ApiQuery({ name: 'to', required: false, example: '2026-12-31' })
  @ApiResponse({ status: 200, description: 'Paginated audit log entries' })
  @ApiResponse({ status: 403, description: 'Insufficient RBAC permissions' })
  async listAuditLogs(
    @Query(new ZodValidationPipe(listAuditLogsQuerySchema))
    query: ListAuditLogsQueryInput,
  ) {
    return this.auditLogsService.listAuditLogs(query);
  }
}
