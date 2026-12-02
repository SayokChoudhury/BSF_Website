import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { AuthGuard } from '../../common/guards/auth.guard.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { RbacPermissionsGuard } from '../../common/guards/rbac.guard.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { extractRequestClientInfo } from '../../common/utils/request-client.util.js';
import { ContentStatus } from '../../generated/prisma/client.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import {
  type AdminStaffMemberView,
  type CreateStaffInput,
  createStaffSchema,
  CreateStaffSwaggerDto,
  type ListAdminStaffQueryInput,
  listAdminStaffQuerySchema,
  type PublicStaffMemberView,
  type ReorderStaffInput,
  reorderStaffSchema,
  ReorderStaffSwaggerDto,
  staffUuidParamSchema,
  type UpdateStaffInput,
  updateStaffSchema,
  UpdateStaffSwaggerDto,
} from './staff.schemas.js';
import { StaffService } from './staff.service.js';

@ApiTags('Staff')
@Controller('api/v1/staff')
export class PublicStaffController {
  constructor(private readonly staffService: StaffService) {}

  @Get()
  @ApiOperation({
    summary:
      'List published staff profiles ordered by displayOrder (hides unverified qualifications)',
  })
  @ApiResponse({ status: 200, description: 'Published staff profiles' })
  async listPublicStaff(): Promise<PublicStaffMemberView[]> {
    return this.staffService.listPublicStaff();
  }
}

@ApiTags('Staff')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/staff')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class AdminStaffController {
  constructor(private readonly staffService: StaffService) {}

  @Get()
  @RequirePermissions('staff:manage')
  @ApiOperation({ summary: 'List all staff profiles (paginated)' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'status', required: false, enum: ContentStatus })
  @ApiQuery({
    name: 'qualificationsVerified',
    required: false,
    enum: ['true', 'false'],
  })
  @ApiQuery({ name: 'search', required: false })
  @ApiResponse({ status: 200, description: 'Paginated admin staff profiles' })
  async listAdminStaff(
    @Query(new ZodValidationPipe(listAdminStaffQuerySchema))
    query: ListAdminStaffQueryInput,
  ) {
    return this.staffService.listAdminStaff(query);
  }

  // Declared before `:id` routes so `PATCH /reorder` is matched explicitly.
  @Patch('reorder')
  @RequirePermissions('staff:manage')
  @ApiOperation({
    summary: 'Update displayOrder across multiple staff profiles atomically',
  })
  @ApiBody({ type: ReorderStaffSwaggerDto })
  @ApiResponse({ status: 200, description: 'Staff display order updated' })
  async reorderStaff(
    @Body(new ZodValidationPipe(reorderStaffSchema)) body: ReorderStaffInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<{ reorderedCount: number }> {
    return this.staffService.reorderStaff(
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Get(':id')
  @RequirePermissions('staff:manage')
  @ApiOperation({ summary: 'Get single staff profile details' })
  @ApiResponse({ status: 200, description: 'Staff profile found' })
  @ApiResponse({ status: 404, description: 'Staff profile not found' })
  async getAdminStaff(
    @Param('id', new ZodValidationPipe(staffUuidParamSchema)) id: string,
  ): Promise<AdminStaffMemberView> {
    return this.staffService.getAdminStaffById(id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('staff:manage')
  @ApiOperation({ summary: 'Create a new draft staff profile' })
  @ApiBody({ type: CreateStaffSwaggerDto })
  @ApiResponse({ status: 201, description: 'Draft staff profile created' })
  async createStaff(
    @Body(new ZodValidationPipe(createStaffSchema)) body: CreateStaffInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminStaffMemberView> {
    return this.staffService.createStaff(
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Patch(':id')
  @RequirePermissions('staff:manage')
  @ApiOperation({
    summary: 'Update staff profile details or qualification verification flag',
  })
  @ApiBody({ type: UpdateStaffSwaggerDto })
  @ApiResponse({ status: 200, description: 'Staff profile updated' })
  async updateStaff(
    @Param('id', new ZodValidationPipe(staffUuidParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateStaffSchema)) body: UpdateStaffInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminStaffMemberView> {
    return this.staffService.updateStaff(
      id,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post(':id/publish')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('staff:manage')
  @ApiOperation({ summary: 'Publish a staff profile and revalidate cache' })
  @ApiResponse({ status: 200, description: 'Staff profile published' })
  async publishStaff(
    @Param('id', new ZodValidationPipe(staffUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminStaffMemberView> {
    return this.staffService.publishStaff(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post(':id/unpublish')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('staff:manage')
  @ApiOperation({ summary: 'Unpublish a staff profile and revalidate cache' })
  @ApiResponse({ status: 200, description: 'Staff profile unpublished' })
  async unpublishStaff(
    @Param('id', new ZodValidationPipe(staffUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminStaffMemberView> {
    return this.staffService.unpublishStaff(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Delete(':id')
  @RequirePermissions('staff:manage')
  @ApiOperation({ summary: 'Soft-delete a staff profile' })
  @ApiResponse({ status: 200, description: 'Staff profile deleted' })
  async deleteStaff(
    @Param('id', new ZodValidationPipe(staffUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<{ deleted: true; id: string }> {
    return this.staffService.deleteStaff(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }
}
