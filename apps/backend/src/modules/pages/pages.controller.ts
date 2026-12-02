import {
  Body,
  Controller,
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
  type CreatePreviewTokenInput,
  createPreviewTokenSchema,
  CreatePreviewTokenSwaggerDto,
  pageSlugParamSchema,
  type PreviewTokenResponse,
  sectionKeyParamSchema,
  type UpdatePageInput,
  updatePageSchema,
  type UpdatePageSectionInput,
  updatePageSectionSchema,
  UpdatePageSectionSwaggerDto,
  UpdatePageSwaggerDto,
  type WebsitePageView,
} from './pages.schemas.js';
import { PagesService } from './pages.service.js';

@ApiTags('Pages & Preview')
@Controller('api/v1/pages')
export class PublicPagesController {
  constructor(private readonly pagesService: PagesService) {}

  @Get(':slug/preview')
  @ApiOperation({
    summary:
      'Fetch unpublished/draft page content using a signed 5-minute preview token',
  })
  @ApiQuery({ name: 'token', required: true })
  @ApiResponse({ status: 200, description: 'Draft page preview payload' })
  @ApiResponse({ status: 401, description: 'Invalid or expired preview token' })
  async previewPage(
    @Param('slug', new ZodValidationPipe(pageSlugParamSchema)) slug: string,
    @Query('token') token: string | undefined,
  ): Promise<WebsitePageView> {
    return this.pagesService.getDraftPreviewPageBySlug(slug, token);
  }

  @Get(':slug')
  @ApiOperation({
    summary: 'Get a published website page with its visible ordered sections',
  })
  @ApiResponse({ status: 200, description: 'Published page payload' })
  @ApiResponse({ status: 404, description: 'Published page not found' })
  async getPublicPage(
    @Param('slug', new ZodValidationPipe(pageSlugParamSchema)) slug: string,
  ): Promise<WebsitePageView> {
    return this.pagesService.getPublicPageBySlug(slug);
  }
}

@ApiTags('Pages & Preview')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/pages')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class AdminPagesController {
  constructor(private readonly pagesService: PagesService) {}

  @Get()
  @RequirePermissions('content:read_draft')
  @ApiOperation({ summary: 'List all CMS pages and their sections' })
  @ApiResponse({ status: 200, description: 'All website pages' })
  async listAdminPages(): Promise<WebsitePageView[]> {
    return this.pagesService.listAdminPages();
  }

  @Get(':slug')
  @RequirePermissions('content:read_draft')
  @ApiOperation({
    summary: 'Get full admin page detail including hidden/draft sections',
  })
  @ApiResponse({ status: 200, description: 'Admin page detail' })
  @ApiResponse({ status: 404, description: 'Page not found' })
  async getAdminPage(
    @Param('slug', new ZodValidationPipe(pageSlugParamSchema)) slug: string,
  ): Promise<WebsitePageView> {
    return this.pagesService.getAdminPageBySlug(slug);
  }

  @Patch(':slug')
  @RequirePermissions('content:write')
  @ApiOperation({ summary: 'Update page title, SEO metadata, or revert to DRAFT' })
  @ApiBody({ type: UpdatePageSwaggerDto })
  @ApiResponse({ status: 200, description: 'Page updated' })
  async updatePage(
    @Param('slug', new ZodValidationPipe(pageSlugParamSchema)) slug: string,
    @Body(new ZodValidationPipe(updatePageSchema)) body: UpdatePageInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<WebsitePageView> {
    return this.pagesService.updatePage(
      slug,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Patch(':slug/sections/:sectionKey')
  @RequirePermissions('content:write')
  @ApiOperation({
    summary: 'Edit a page section heading, bodyJson, visibility, or order',
  })
  @ApiBody({ type: UpdatePageSectionSwaggerDto })
  @ApiResponse({ status: 200, description: 'Page section updated' })
  @ApiResponse({ status: 404, description: 'Page or section not found' })
  async updatePageSection(
    @Param('slug', new ZodValidationPipe(pageSlugParamSchema)) slug: string,
    @Param('sectionKey', new ZodValidationPipe(sectionKeyParamSchema))
    sectionKey: string,
    @Body(new ZodValidationPipe(updatePageSectionSchema))
    body: UpdatePageSectionInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<WebsitePageView> {
    return this.pagesService.updatePageSection(
      slug,
      sectionKey,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post(':slug/publish')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('content:publish')
  @ApiOperation({
    summary: 'Publish a page and trigger frontend ISR cache revalidation',
  })
  @ApiResponse({ status: 200, description: 'Page published' })
  async publishPage(
    @Param('slug', new ZodValidationPipe(pageSlugParamSchema)) slug: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<WebsitePageView> {
    return this.pagesService.publishPage(
      slug,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post(':slug/unpublish')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('content:publish')
  @ApiOperation({
    summary: 'Unpublish a page and trigger frontend ISR cache revalidation',
  })
  @ApiResponse({ status: 200, description: 'Page unpublished' })
  async unpublishPage(
    @Param('slug', new ZodValidationPipe(pageSlugParamSchema)) slug: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<WebsitePageView> {
    return this.pagesService.unpublishPage(
      slug,
      actor,
      extractRequestClientInfo(request),
    );
  }
}

@ApiTags('Pages & Preview')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/preview-token')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class AdminPreviewTokenController {
  constructor(private readonly pagesService: PagesService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('content:read_draft')
  @ApiOperation({
    summary: 'Issue a 5-minute HMAC-SHA256 preview token for draft CMS content',
  })
  @ApiBody({ type: CreatePreviewTokenSwaggerDto })
  @ApiResponse({ status: 200, description: 'Signed 5-minute preview token' })
  @ApiResponse({ status: 404, description: 'Target slug not found' })
  async createPreviewToken(
    @Body(new ZodValidationPipe(createPreviewTokenSchema))
    body: CreatePreviewTokenInput,
  ): Promise<PreviewTokenResponse> {
    return this.pagesService.createPreviewToken(body);
  }
}
