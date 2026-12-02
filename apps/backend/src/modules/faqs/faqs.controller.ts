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
  type AdminFaqCategoryView,
  type AdminFaqView,
  type CreateFaqCategoryInput,
  createFaqCategorySchema,
  CreateFaqCategorySwaggerDto,
  type CreateFaqInput,
  createFaqSchema,
  CreateFaqSwaggerDto,
  faqUuidParamSchema,
  type ListAdminFaqsQueryInput,
  listAdminFaqsQuerySchema,
  type PublicFaqCategoryGroupView,
  type UpdateFaqCategoryInput,
  updateFaqCategorySchema,
  UpdateFaqCategorySwaggerDto,
  type UpdateFaqInput,
  updateFaqSchema,
  UpdateFaqSwaggerDto,
} from './faqs.schemas.js';
import { FaqsService } from './faqs.service.js';

@ApiTags('FAQs')
@Controller('api/v1/faqs')
export class PublicFaqsController {
  constructor(private readonly faqsService: FaqsService) {}

  @Get()
  @ApiOperation({
    summary:
      'Get ordered FAQ categories nested with ordered published FAQ items',
  })
  @ApiResponse({ status: 200, description: 'Grouped published FAQs' })
  async listPublicFaqs(): Promise<PublicFaqCategoryGroupView[]> {
    return this.faqsService.listPublicFaqs();
  }
}

@ApiTags('FAQs')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/faq-categories')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class AdminFaqCategoriesController {
  constructor(private readonly faqsService: FaqsService) {}

  @Get()
  @RequirePermissions('content:read_draft')
  @ApiOperation({ summary: 'List all FAQ categories ordered by displayOrder' })
  @ApiResponse({ status: 200, description: 'FAQ categories list' })
  async listCategories(): Promise<AdminFaqCategoryView[]> {
    return this.faqsService.listAdminCategories();
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('content:write')
  @ApiOperation({ summary: 'Create a new FAQ category' })
  @ApiBody({ type: CreateFaqCategorySwaggerDto })
  @ApiResponse({ status: 201, description: 'FAQ category created' })
  async createCategory(
    @Body(new ZodValidationPipe(createFaqCategorySchema))
    body: CreateFaqCategoryInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminFaqCategoryView> {
    return this.faqsService.createCategory(
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Patch(':id')
  @RequirePermissions('content:write')
  @ApiOperation({ summary: 'Update an FAQ category' })
  @ApiBody({ type: UpdateFaqCategorySwaggerDto })
  @ApiResponse({ status: 200, description: 'FAQ category updated' })
  async updateCategory(
    @Param('id', new ZodValidationPipe(faqUuidParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateFaqCategorySchema))
    body: UpdateFaqCategoryInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminFaqCategoryView> {
    return this.faqsService.updateCategory(
      id,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Delete(':id')
  @RequirePermissions('content:delete')
  @ApiOperation({
    summary: 'Delete an empty FAQ category (blocked with 409 if FAQs exist)',
  })
  @ApiResponse({ status: 200, description: 'FAQ category deleted' })
  @ApiResponse({ status: 409, description: 'Category still contains FAQs' })
  async deleteCategory(
    @Param('id', new ZodValidationPipe(faqUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<{ deleted: true; id: string }> {
    return this.faqsService.deleteCategory(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }
}

@ApiTags('FAQs')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/faqs')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class AdminFaqsController {
  constructor(private readonly faqsService: FaqsService) {}

  @Get()
  @RequirePermissions('content:read_draft')
  @ApiOperation({ summary: 'List all FAQ items (paginated)' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'categoryId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: ContentStatus })
  @ApiQuery({ name: 'search', required: false })
  @ApiResponse({ status: 200, description: 'Paginated admin FAQ items' })
  async listAdminFaqs(
    @Query(new ZodValidationPipe(listAdminFaqsQuerySchema))
    query: ListAdminFaqsQueryInput,
  ) {
    return this.faqsService.listAdminFaqs(query);
  }

  @Get(':id')
  @RequirePermissions('content:read_draft')
  @ApiOperation({ summary: 'Get FAQ item detail by ID' })
  @ApiResponse({ status: 200, description: 'FAQ item found' })
  async getAdminFaq(
    @Param('id', new ZodValidationPipe(faqUuidParamSchema)) id: string,
  ): Promise<AdminFaqView> {
    return this.faqsService.getAdminFaqById(id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('content:write')
  @ApiOperation({ summary: 'Create a new draft FAQ item' })
  @ApiBody({ type: CreateFaqSwaggerDto })
  @ApiResponse({ status: 201, description: 'Draft FAQ item created' })
  async createFaq(
    @Body(new ZodValidationPipe(createFaqSchema)) body: CreateFaqInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminFaqView> {
    return this.faqsService.createFaq(
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Patch(':id')
  @RequirePermissions('content:write')
  @ApiOperation({ summary: 'Update FAQ question, answer, category, or order' })
  @ApiBody({ type: UpdateFaqSwaggerDto })
  @ApiResponse({ status: 200, description: 'FAQ item updated' })
  async updateFaq(
    @Param('id', new ZodValidationPipe(faqUuidParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateFaqSchema)) body: UpdateFaqInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminFaqView> {
    return this.faqsService.updateFaq(
      id,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post(':id/publish')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('content:publish')
  @ApiOperation({ summary: 'Publish an FAQ item and revalidate cache' })
  @ApiResponse({ status: 200, description: 'FAQ published' })
  async publishFaq(
    @Param('id', new ZodValidationPipe(faqUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminFaqView> {
    return this.faqsService.publishFaq(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post(':id/unpublish')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('content:publish')
  @ApiOperation({ summary: 'Unpublish an FAQ item and revalidate cache' })
  @ApiResponse({ status: 200, description: 'FAQ unpublished' })
  async unpublishFaq(
    @Param('id', new ZodValidationPipe(faqUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminFaqView> {
    return this.faqsService.unpublishFaq(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Delete(':id')
  @RequirePermissions('content:delete')
  @ApiOperation({ summary: 'Soft-delete an FAQ item' })
  @ApiResponse({ status: 200, description: 'FAQ deleted' })
  async deleteFaq(
    @Param('id', new ZodValidationPipe(faqUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<{ deleted: true; id: string }> {
    return this.faqsService.deleteFaq(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }
}
