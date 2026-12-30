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
  type BlogArticleView,
  blogSlugSchema,
  blogUuidParamSchema,
  type CreateBlogArticleInput,
  createBlogArticleSchema,
  CreateBlogArticleSwaggerDto,
  type ListAdminBlogQueryInput,
  listAdminBlogQuerySchema,
  type ListPublicBlogQueryInput,
  listPublicBlogQuerySchema,
  type UpdateBlogArticleInput,
  updateBlogArticleSchema,
  UpdateBlogArticleSwaggerDto,
} from './blog.schemas.js';
import { BlogService } from './blog.service.js';

@ApiTags('Blog')
@Controller('api/v1/blog')
export class PublicBlogController {
  constructor(private readonly blogService: BlogService) {}

  @Get()
  @ApiOperation({
    summary:
      'List published awareness blog articles (paginated, filterable by topic & search)',
  })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 10 })
  @ApiQuery({ name: 'topic', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiResponse({ status: 200, description: 'Paginated published blog articles' })
  async listPublicArticles(
    @Query(new ZodValidationPipe(listPublicBlogQuerySchema))
    query: ListPublicBlogQueryInput,
  ) {
    return this.blogService.listPublicArticles(query);
  }

  @Get(':slug/preview')
  @ApiOperation({
    summary:
      'Fetch unpublished/draft blog article content using a signed 5-minute preview token',
  })
  @ApiQuery({ name: 'token', required: true })
  @ApiResponse({ status: 200, description: 'Draft blog article preview payload' })
  @ApiResponse({ status: 401, description: 'Invalid or expired preview token' })
  @ApiResponse({ status: 404, description: 'Blog article not found' })
  async previewArticle(
    @Param('slug', new ZodValidationPipe(blogSlugSchema)) slug: string,
    @Query('token') token: string | undefined,
  ): Promise<BlogArticleView> {
    return this.blogService.getDraftPreviewArticleBySlug(slug, token);
  }

  @Get(':slug')
  @ApiOperation({ summary: 'Get a published awareness article by slug' })
  @ApiResponse({ status: 200, description: 'Published blog article' })
  @ApiResponse({ status: 404, description: 'Article not found' })
  async getPublicArticleBySlug(
    @Param('slug', new ZodValidationPipe(blogSlugSchema)) slug: string,
  ): Promise<BlogArticleView> {
    return this.blogService.getPublicArticleBySlug(slug);
  }
}

@ApiTags('Blog')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/blog')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class AdminBlogController {
  constructor(private readonly blogService: BlogService) {}

  @Get()
  @RequirePermissions('content:read_draft')
  @ApiOperation({ summary: 'List all blog articles (paginated)' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'status', required: false, enum: ContentStatus })
  @ApiQuery({ name: 'topic', required: false })
  @ApiQuery({
    name: 'isMedicalTopic',
    required: false,
    enum: ['true', 'false'],
  })
  @ApiQuery({ name: 'search', required: false })
  @ApiResponse({ status: 200, description: 'Paginated admin blog articles' })
  async listAdminArticles(
    @Query(new ZodValidationPipe(listAdminBlogQuerySchema))
    query: ListAdminBlogQueryInput,
  ) {
    return this.blogService.listAdminArticles(query);
  }

  @Get(':id')
  @RequirePermissions('content:read_draft')
  @ApiOperation({ summary: 'Get blog article detail by ID' })
  @ApiResponse({ status: 200, description: 'Blog article found' })
  async getAdminArticle(
    @Param('id', new ZodValidationPipe(blogUuidParamSchema)) id: string,
  ): Promise<BlogArticleView> {
    return this.blogService.getAdminArticleById(id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('content:write')
  @ApiOperation({ summary: 'Create a new draft blog article (sanitizes HTML)' })
  @ApiBody({ type: CreateBlogArticleSwaggerDto })
  @ApiResponse({ status: 201, description: 'Draft blog article created' })
  async createArticle(
    @Body(new ZodValidationPipe(createBlogArticleSchema))
    body: CreateBlogArticleInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<BlogArticleView> {
    return this.blogService.createArticle(
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Patch(':id')
  @RequirePermissions('content:write')
  @ApiOperation({ summary: 'Update blog article fields (sanitizes HTML content)' })
  @ApiBody({ type: UpdateBlogArticleSwaggerDto })
  @ApiResponse({ status: 200, description: 'Blog article updated' })
  async updateArticle(
    @Param('id', new ZodValidationPipe(blogUuidParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateBlogArticleSchema))
    body: UpdateBlogArticleInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<BlogArticleView> {
    return this.blogService.updateArticle(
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
      'Publish blog article (requires medicallyReviewed=true when isMedicalTopic=true)',
  })
  @ApiResponse({ status: 200, description: 'Blog article published' })
  @ApiResponse({
    status: 400,
    description: 'Medical review confirmation required',
  })
  async publishArticle(
    @Param('id', new ZodValidationPipe(blogUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<BlogArticleView> {
    return this.blogService.publishArticle(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post(':id/unpublish')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('content:publish')
  @ApiOperation({ summary: 'Unpublish blog article and revalidate cache' })
  @ApiResponse({ status: 200, description: 'Blog article unpublished' })
  async unpublishArticle(
    @Param('id', new ZodValidationPipe(blogUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<BlogArticleView> {
    return this.blogService.unpublishArticle(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Delete(':id')
  @RequirePermissions('content:delete')
  @ApiOperation({ summary: 'Soft-delete a blog article' })
  @ApiResponse({ status: 200, description: 'Blog article deleted' })
  async deleteArticle(
    @Param('id', new ZodValidationPipe(blogUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<{ deleted: true; id: string }> {
    return this.blogService.deleteArticle(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }
}
