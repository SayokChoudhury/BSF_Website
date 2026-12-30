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
  AnnouncementType,
  ContentStatus,
} from '../../generated/prisma/client.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import {
  announcementSlugSchema,
  announcementUuidParamSchema,
  type AnnouncementView,
  type CreateAnnouncementInput,
  createAnnouncementSchema,
  CreateAnnouncementSwaggerDto,
  type ListAdminAnnouncementsQueryInput,
  listAdminAnnouncementsQuerySchema,
  type ListPublicAnnouncementsQueryInput,
  listPublicAnnouncementsQuerySchema,
  type UpdateAnnouncementInput,
  updateAnnouncementSchema,
  UpdateAnnouncementSwaggerDto,
} from './announcements.schemas.js';
import { AnnouncementsService } from './announcements.service.js';

@ApiTags('Announcements')
@Controller('api/v1/announcements')
export class PublicAnnouncementsController {
  constructor(private readonly announcementsService: AnnouncementsService) {}

  @Get()
  @ApiOperation({
    summary: 'List published announcements (paginated, pinned first)',
  })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 10 })
  @ApiQuery({ name: 'announcementType', required: false, enum: AnnouncementType })
  @ApiResponse({ status: 200, description: 'Paginated published announcements' })
  async listPublicAnnouncements(
    @Query(new ZodValidationPipe(listPublicAnnouncementsQuerySchema))
    query: ListPublicAnnouncementsQueryInput,
  ) {
    return this.announcementsService.listPublicAnnouncements(query);
  }

  @Get(':slug/preview')
  @ApiOperation({
    summary:
      'Fetch unpublished/draft announcement content using a signed 5-minute preview token',
  })
  @ApiQuery({ name: 'token', required: true })
  @ApiResponse({ status: 200, description: 'Draft announcement preview payload' })
  @ApiResponse({ status: 401, description: 'Invalid or expired preview token' })
  @ApiResponse({ status: 404, description: 'Announcement not found' })
  async previewAnnouncement(
    @Param('slug', new ZodValidationPipe(announcementSlugSchema)) slug: string,
    @Query('token') token: string | undefined,
  ): Promise<AnnouncementView> {
    return this.announcementsService.getDraftPreviewAnnouncementBySlug(
      slug,
      token,
    );
  }

  @Get(':slug')
  @ApiOperation({ summary: 'Get published announcement details by slug' })
  @ApiResponse({ status: 200, description: 'Published announcement' })
  @ApiResponse({ status: 404, description: 'Announcement not found' })
  async getPublicAnnouncementBySlug(
    @Param('slug', new ZodValidationPipe(announcementSlugSchema)) slug: string,
  ): Promise<AnnouncementView> {
    return this.announcementsService.getPublicAnnouncementBySlug(slug);
  }
}

@ApiTags('Announcements')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/announcements')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class AdminAnnouncementsController {
  constructor(private readonly announcementsService: AnnouncementsService) {}

  @Get()
  @RequirePermissions('content:read_draft')
  @ApiOperation({ summary: 'List all announcements (paginated)' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'status', required: false, enum: ContentStatus })
  @ApiQuery({ name: 'announcementType', required: false, enum: AnnouncementType })
  @ApiQuery({ name: 'isPinned', required: false, enum: ['true', 'false'] })
  @ApiQuery({ name: 'search', required: false })
  @ApiResponse({ status: 200, description: 'Paginated admin announcements' })
  async listAdminAnnouncements(
    @Query(new ZodValidationPipe(listAdminAnnouncementsQuerySchema))
    query: ListAdminAnnouncementsQueryInput,
  ) {
    return this.announcementsService.listAdminAnnouncements(query);
  }

  @Get(':id')
  @RequirePermissions('content:read_draft')
  @ApiOperation({ summary: 'Get announcement detail by ID' })
  @ApiResponse({ status: 200, description: 'Announcement found' })
  async getAdminAnnouncement(
    @Param('id', new ZodValidationPipe(announcementUuidParamSchema)) id: string,
  ): Promise<AnnouncementView> {
    return this.announcementsService.getAdminAnnouncementById(id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('content:write')
  @ApiOperation({ summary: 'Create a new draft announcement (sanitizes HTML)' })
  @ApiBody({ type: CreateAnnouncementSwaggerDto })
  @ApiResponse({ status: 201, description: 'Draft announcement created' })
  async createAnnouncement(
    @Body(new ZodValidationPipe(createAnnouncementSchema))
    body: CreateAnnouncementInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AnnouncementView> {
    return this.announcementsService.createAnnouncement(
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Patch(':id')
  @RequirePermissions('content:write')
  @ApiOperation({ summary: 'Update announcement fields (sanitizes HTML body)' })
  @ApiBody({ type: UpdateAnnouncementSwaggerDto })
  @ApiResponse({ status: 200, description: 'Announcement updated' })
  async updateAnnouncement(
    @Param('id', new ZodValidationPipe(announcementUuidParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateAnnouncementSchema))
    body: UpdateAnnouncementInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AnnouncementView> {
    return this.announcementsService.updateAnnouncement(
      id,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post(':id/publish')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('content:publish')
  @ApiOperation({ summary: 'Publish announcement and revalidate cache' })
  @ApiResponse({ status: 200, description: 'Announcement published' })
  async publishAnnouncement(
    @Param('id', new ZodValidationPipe(announcementUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AnnouncementView> {
    return this.announcementsService.publishAnnouncement(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post(':id/unpublish')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('content:publish')
  @ApiOperation({ summary: 'Unpublish announcement and revalidate cache' })
  @ApiResponse({ status: 200, description: 'Announcement unpublished' })
  async unpublishAnnouncement(
    @Param('id', new ZodValidationPipe(announcementUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AnnouncementView> {
    return this.announcementsService.unpublishAnnouncement(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Delete(':id')
  @RequirePermissions('content:delete')
  @ApiOperation({ summary: 'Soft-delete an announcement' })
  @ApiResponse({ status: 200, description: 'Announcement deleted' })
  async deleteAnnouncement(
    @Param('id', new ZodValidationPipe(announcementUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<{ deleted: true; id: string }> {
    return this.announcementsService.deleteAnnouncement(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }
}
