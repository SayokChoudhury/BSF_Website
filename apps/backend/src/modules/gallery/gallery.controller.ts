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
import {
  ContentStatus,
  GalleryCategory,
} from '../../generated/prisma/client.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import {
  type CreateGalleryItemInput,
  createGalleryItemSchema,
  CreateGalleryItemSwaggerDto,
  type GalleryItemView,
  galleryUuidParamSchema,
  type ListAdminGalleryQueryInput,
  listAdminGalleryQuerySchema,
  type ListPublicGalleryQueryInput,
  listPublicGalleryQuerySchema,
  type UpdateGalleryItemInput,
  updateGalleryItemSchema,
  UpdateGalleryItemSwaggerDto,
} from './gallery.schemas.js';
import { GalleryService } from './gallery.service.js';

@ApiTags('Gallery')
@Controller('api/v1/gallery')
export class PublicGalleryController {
  constructor(private readonly galleryService: GalleryService) {}

  @Get()
  @ApiOperation({
    summary:
      'List published & consent-verified gallery items ordered by displayOrder',
  })
  @ApiQuery({ name: 'category', required: false, enum: GalleryCategory })
  @ApiResponse({ status: 200, description: 'Published gallery items' })
  async listPublicGallery(
    @Query(new ZodValidationPipe(listPublicGalleryQuerySchema))
    query: ListPublicGalleryQueryInput,
  ): Promise<GalleryItemView[]> {
    return this.galleryService.listPublicGallery(query);
  }
}

@ApiTags('Gallery')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/gallery')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class AdminGalleryController {
  constructor(private readonly galleryService: GalleryService) {}

  @Get()
  @RequirePermissions('content:read_draft')
  @ApiOperation({ summary: 'List all gallery items (paginated)' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'status', required: false, enum: ContentStatus })
  @ApiQuery({ name: 'category', required: false, enum: GalleryCategory })
  @ApiQuery({ name: 'consentVerified', required: false, enum: ['true', 'false'] })
  @ApiResponse({ status: 200, description: 'Paginated gallery list' })
  async listAdminGallery(
    @Query(new ZodValidationPipe(listAdminGalleryQuerySchema))
    query: ListAdminGalleryQueryInput,
  ) {
    return this.galleryService.listAdminGallery(query);
  }

  @Get(':id')
  @RequirePermissions('content:read_draft')
  @ApiOperation({ summary: 'Get gallery item detail by ID' })
  @ApiResponse({ status: 200, description: 'Gallery item found' })
  async getAdminGallery(
    @Param('id', new ZodValidationPipe(galleryUuidParamSchema)) id: string,
  ): Promise<GalleryItemView> {
    return this.galleryService.getAdminGalleryById(id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('content:write')
  @ApiOperation({ summary: 'Create a new draft gallery item' })
  @ApiBody({ type: CreateGalleryItemSwaggerDto })
  @ApiResponse({ status: 201, description: 'Draft gallery item created' })
  async createGalleryItem(
    @Body(new ZodValidationPipe(createGalleryItemSchema))
    body: CreateGalleryItemInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<GalleryItemView> {
    return this.galleryService.createGalleryItem(
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Patch(':id')
  @RequirePermissions('content:write')
  @ApiOperation({ summary: 'Update gallery item details or consent flag' })
  @ApiBody({ type: UpdateGalleryItemSwaggerDto })
  @ApiResponse({ status: 200, description: 'Gallery item updated' })
  async updateGalleryItem(
    @Param('id', new ZodValidationPipe(galleryUuidParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateGalleryItemSchema))
    body: UpdateGalleryItemInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<GalleryItemView> {
    return this.galleryService.updateGalleryItem(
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
    summary: 'Publish gallery item (requires consentVerified=true)',
  })
  @ApiResponse({ status: 200, description: 'Gallery item published' })
  @ApiResponse({ status: 400, description: 'Consent verification required' })
  async publishGalleryItem(
    @Param('id', new ZodValidationPipe(galleryUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<GalleryItemView> {
    return this.galleryService.publishGalleryItem(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post(':id/unpublish')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('content:publish')
  @ApiOperation({ summary: 'Unpublish gallery item and revalidate cache' })
  @ApiResponse({ status: 200, description: 'Gallery item unpublished' })
  async unpublishGalleryItem(
    @Param('id', new ZodValidationPipe(galleryUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<GalleryItemView> {
    return this.galleryService.unpublishGalleryItem(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Delete(':id')
  @RequirePermissions('content:delete')
  @ApiOperation({ summary: 'Soft-delete a gallery item' })
  @ApiResponse({ status: 200, description: 'Gallery item deleted' })
  async deleteGalleryItem(
    @Param('id', new ZodValidationPipe(galleryUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<{ deleted: true; id: string }> {
    return this.galleryService.deleteGalleryItem(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }
}
