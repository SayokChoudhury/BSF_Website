import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { AuthGuard } from '../../common/guards/auth.guard.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { RbacPermissionsGuard } from '../../common/guards/rbac.guard.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { DashboardMetricsResponse } from './dashboard.schemas.js';
import { DashboardService } from './dashboard.service.js';

@ApiTags('Admin Dashboard')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/dashboard')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get()
  @RequirePermissions('dashboard:read')
  @ApiOperation({
    summary:
      'Get real-time dashboard metrics scoped to the authenticated user RBAC permissions',
  })
  @ApiResponse({
    status: 200,
    description:
      'Permission-scoped enquiry counters, CMS published/draft counts, and recent audit actions',
  })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 403, description: 'Insufficient RBAC permissions' })
  async getDashboardMetrics(
    @CurrentUser() actor: AuthenticatedUserView,
  ): Promise<DashboardMetricsResponse> {
    return this.dashboardService.getDashboardMetrics(actor);
  }
}
