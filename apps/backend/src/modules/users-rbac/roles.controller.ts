import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { AuthGuard } from '../../common/guards/auth.guard.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { RbacPermissionsGuard } from '../../common/guards/rbac.guard.js';
import type { RoleWithPermissionsView } from './users-rbac.schemas.js';
import { UsersRbacService } from './users-rbac.service.js';

@ApiTags('Admin Users & RBAC')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/roles')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class RolesController {
  constructor(private readonly usersRbacService: UsersRbacService) {}

  @Get()
  @RequirePermissions('roles:manage')
  @ApiOperation({ summary: 'List all RBAC roles and assigned permission codes' })
  @ApiResponse({ status: 200, description: 'RBAC role and permission matrix' })
  @ApiResponse({ status: 403, description: 'Insufficient RBAC permissions' })
  async listRoles(): Promise<RoleWithPermissionsView[]> {
    return this.usersRbacService.listRoles();
  }
}
