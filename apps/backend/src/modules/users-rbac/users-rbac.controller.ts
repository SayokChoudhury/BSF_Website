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
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import {
  type AdminUserSummaryView,
  type CreateAdminUserInput,
  createAdminUserSchema,
  CreateAdminUserSwaggerDto,
  type ListUsersQueryInput,
  listUsersQuerySchema,
  type UpdateAdminUserInput,
  updateAdminUserSchema,
  UpdateAdminUserSwaggerDto,
  type UpdateUserRolesInput,
  updateUserRolesSchema,
  UpdateUserRolesSwaggerDto,
  uuidParamSchema,
} from './users-rbac.schemas.js';
import { UsersRbacService } from './users-rbac.service.js';

@ApiTags('Admin Users & RBAC')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/users')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class UsersController {
  constructor(private readonly usersRbacService: UsersRbacService) {}

  @Get()
  @RequirePermissions('users:manage')
  @ApiOperation({ summary: 'List administrator accounts (paginated)' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'isActive', required: false, enum: ['true', 'false'] })
  @ApiQuery({ name: 'role', required: false, example: 'CONTENT_MANAGER' })
  @ApiResponse({ status: 200, description: 'Paginated administrator list' })
  @ApiResponse({ status: 403, description: 'Insufficient RBAC permissions' })
  async listUsers(
    @Query(new ZodValidationPipe(listUsersQuerySchema))
    query: ListUsersQueryInput,
  ) {
    return this.usersRbacService.listUsers(query);
  }

  @Get(':id')
  @RequirePermissions('users:manage')
  @ApiOperation({ summary: 'Get single administrator account detail' })
  @ApiResponse({ status: 200, description: 'Administrator account found' })
  @ApiResponse({ status: 404, description: 'Administrator not found' })
  async getUser(
    @Param('id', new ZodValidationPipe(uuidParamSchema)) id: string,
  ): Promise<AdminUserSummaryView> {
    return this.usersRbacService.getUserById(id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('users:manage')
  @ApiOperation({ summary: 'Create a new staff administrator account' })
  @ApiBody({ type: CreateAdminUserSwaggerDto })
  @ApiResponse({ status: 201, description: 'Administrator created' })
  @ApiResponse({ status: 409, description: 'Duplicate email address' })
  async createUser(
    @Body(new ZodValidationPipe(createAdminUserSchema))
    body: CreateAdminUserInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminUserSummaryView> {
    return this.usersRbacService.createUser(body, actor, extractRequestClientInfo(request));
  }

  @Patch(':id')
  @RequirePermissions('users:manage')
  @ApiOperation({
    summary: 'Update administrator profile, active status, or account lock state',
  })
  @ApiBody({ type: UpdateAdminUserSwaggerDto })
  @ApiResponse({ status: 200, description: 'Administrator updated' })
  @ApiResponse({ status: 400, description: 'Invalid update or self-deactivation attempt' })
  async updateUser(
    @Param('id', new ZodValidationPipe(uuidParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateAdminUserSchema))
    body: UpdateAdminUserInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminUserSummaryView> {
    return this.usersRbacService.updateUser(
      id,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Patch(':id/roles')
  @RequirePermissions('roles:manage')
  @ApiOperation({ summary: 'Assign RBAC roles to an administrator account' })
  @ApiBody({ type: UpdateUserRolesSwaggerDto })
  @ApiResponse({ status: 200, description: 'Roles updated successfully' })
  async updateUserRoles(
    @Param('id', new ZodValidationPipe(uuidParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateUserRolesSchema))
    body: UpdateUserRolesInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminUserSummaryView> {
    return this.usersRbacService.updateUserRoles(
      id,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Delete(':id')
  @RequirePermissions('users:manage')
  @ApiOperation({
    summary: 'Soft-deactivate an administrator account and revoke active sessions',
  })
  @ApiResponse({ status: 200, description: 'Administrator deactivated' })
  @ApiResponse({ status: 400, description: 'Cannot deactivate your own account' })
  async deactivateUser(
    @Param('id', new ZodValidationPipe(uuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<{ deactivated: true; id: string }> {
    return this.usersRbacService.deactivateUser(id, actor, extractRequestClientInfo(request));
  }
}
