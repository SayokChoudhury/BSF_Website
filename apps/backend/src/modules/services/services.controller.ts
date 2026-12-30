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
  type CreateServiceInput,
  createServiceSchema,
  CreateServiceSwaggerDto,
  type ListAdminServicesQueryInput,
  listAdminServicesQuerySchema,
  type ListPublicServicesQueryInput,
  listPublicServicesQuerySchema,
  serviceSlugSchema,
  serviceUuidParamSchema,
  type ServiceView,
  type UpdateServiceInput,
  updateServiceSchema,
  UpdateServiceSwaggerDto,
} from './services.schemas.js';
import { ServicesService } from './services.service.js';

@ApiTags('Services')
@Controller('api/v1/services')
export class PublicServicesController {
  constructor(private readonly servicesService: ServicesService) {}

  @Get()
  @ApiOperation({
    summary: 'List published rehabilitation and counselling services',
  })
  @ApiQuery({ name: 'category', required: false })
  @ApiResponse({ status: 200, description: 'Published services ordered by displayOrder' })
  async listPublicServices(
    @Query(new ZodValidationPipe(listPublicServicesQuerySchema))
    query: ListPublicServicesQueryInput,
  ): Promise<ServiceView[]> {
    return this.servicesService.listPublicServices(query);
  }

  @Get(':slug/preview')
  @ApiOperation({
    summary:
      'Fetch unpublished/draft service content using a signed 5-minute preview token',
  })
  @ApiQuery({ name: 'token', required: true })
  @ApiResponse({ status: 200, description: 'Draft service preview payload' })
  @ApiResponse({ status: 401, description: 'Invalid or expired preview token' })
  @ApiResponse({ status: 404, description: 'Service not found' })
  async previewService(
    @Param('slug', new ZodValidationPipe(serviceSlugSchema)) slug: string,
    @Query('token') token: string | undefined,
  ): Promise<ServiceView> {
    return this.servicesService.getDraftPreviewServiceBySlug(slug, token);
  }

  @Get(':slug')
  @ApiOperation({ summary: 'Get a single published service by slug' })
  @ApiResponse({ status: 200, description: 'Published service details' })
  @ApiResponse({ status: 404, description: 'Published service not found' })
  async getPublicServiceBySlug(
    @Param('slug', new ZodValidationPipe(serviceSlugSchema)) slug: string,
  ): Promise<ServiceView> {
    return this.servicesService.getPublicServiceBySlug(slug);
  }
}

@ApiTags('Services')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/services')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class AdminServicesController {
  constructor(private readonly servicesService: ServicesService) {}

  @Get()
  @RequirePermissions('content:read_draft')
  @ApiOperation({ summary: 'List all rehabilitation services (paginated)' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'status', required: false, enum: ContentStatus })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'isClinical', required: false, enum: ['true', 'false'] })
  @ApiQuery({ name: 'search', required: false })
  @ApiResponse({ status: 200, description: 'Paginated admin services list' })
  async listAdminServices(
    @Query(new ZodValidationPipe(listAdminServicesQuerySchema))
    query: ListAdminServicesQueryInput,
  ) {
    return this.servicesService.listAdminServices(query);
  }

  @Get(':id')
  @RequirePermissions('content:read_draft')
  @ApiOperation({ summary: 'Get service draft or published details by ID' })
  @ApiResponse({ status: 200, description: 'Service found' })
  @ApiResponse({ status: 404, description: 'Service not found' })
  async getAdminService(
    @Param('id', new ZodValidationPipe(serviceUuidParamSchema)) id: string,
  ): Promise<ServiceView> {
    return this.servicesService.getAdminServiceById(id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('content:write')
  @ApiOperation({ summary: 'Create a new draft service' })
  @ApiBody({ type: CreateServiceSwaggerDto })
  @ApiResponse({ status: 201, description: 'Draft service created' })
  @ApiResponse({ status: 409, description: 'Duplicate service slug' })
  async createService(
    @Body(new ZodValidationPipe(createServiceSchema)) body: CreateServiceInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<ServiceView> {
    return this.servicesService.createService(
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Patch(':id')
  @RequirePermissions('content:write')
  @ApiOperation({ summary: 'Update a service record' })
  @ApiBody({ type: UpdateServiceSwaggerDto })
  @ApiResponse({ status: 200, description: 'Service updated' })
  async updateService(
    @Param('id', new ZodValidationPipe(serviceUuidParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateServiceSchema)) body: UpdateServiceInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<ServiceView> {
    return this.servicesService.updateService(
      id,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post(':id/publish')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('content:publish')
  @ApiOperation({
    summary:
      'Publish a service (requires clinicalReviewed=true if isClinical=true) and revalidate frontend cache',
  })
  @ApiResponse({ status: 200, description: 'Service published' })
  @ApiResponse({
    status: 400,
    description: 'Clinical review required before publishing clinical service',
  })
  async publishService(
    @Param('id', new ZodValidationPipe(serviceUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<ServiceView> {
    return this.servicesService.publishService(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post(':id/unpublish')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('content:publish')
  @ApiOperation({ summary: 'Unpublish a live service and revalidate frontend cache' })
  @ApiResponse({ status: 200, description: 'Service unpublished' })
  async unpublishService(
    @Param('id', new ZodValidationPipe(serviceUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<ServiceView> {
    return this.servicesService.unpublishService(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Delete(':id')
  @RequirePermissions('content:delete')
  @ApiOperation({ summary: 'Soft-delete a service record' })
  @ApiResponse({ status: 200, description: 'Service deleted' })
  async deleteService(
    @Param('id', new ZodValidationPipe(serviceUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<{ deleted: true; id: string }> {
    return this.servicesService.deleteService(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }
}
