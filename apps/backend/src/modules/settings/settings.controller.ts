import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { AuthGuard } from '../../common/guards/auth.guard.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { RbacPermissionsGuard } from '../../common/guards/rbac.guard.js';
import { extractRequestClientInfo } from '../../common/utils/request-client.util.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import {
  type AdminWebsiteSettingView,
  type PublicSettingsPayload,
  UpdateSettingSwaggerDto,
  WEBSITE_SETTING_KEYS,
} from './settings.schemas.js';
import { SettingsService } from './settings.service.js';

@ApiTags('Website Settings')
@Controller('api/v1/settings')
export class PublicSettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get('public')
  @ApiOperation({
    summary:
      'Get public foundation identity, contact info, social links, SEO defaults, donation intro, and announcement banner',
  })
  @ApiResponse({ status: 200, description: 'Public settings object' })
  async getPublicSettings(): Promise<PublicSettingsPayload> {
    return this.settingsService.getPublicSettings();
  }
}

@ApiTags('Website Settings')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/settings')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class AdminSettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get()
  @RequirePermissions('settings:manage')
  @ApiOperation({ summary: 'List all website settings keys for administration' })
  @ApiResponse({ status: 200, description: 'All website settings records' })
  @ApiResponse({ status: 403, description: 'Insufficient RBAC permissions' })
  async listSettings(): Promise<AdminWebsiteSettingView[]> {
    return this.settingsService.listAdminSettings();
  }

  @Patch(':key')
  @RequirePermissions('settings:manage')
  @ApiOperation({
    summary:
      'Validate and update a website settings key, log to audit trail, and trigger frontend cache revalidation',
  })
  @ApiParam({ name: 'key', enum: WEBSITE_SETTING_KEYS })
  @ApiBody({ type: UpdateSettingSwaggerDto })
  @ApiResponse({ status: 200, description: 'Setting updated and revalidated' })
  @ApiResponse({ status: 404, description: 'Unknown setting key' })
  @ApiResponse({ status: 422, description: 'Validation error on setting fields' })
  async updateSetting(
    @Param('key') key: string,
    @Body() body: unknown,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminWebsiteSettingView> {
    return this.settingsService.updateSetting(
      key,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }
}
