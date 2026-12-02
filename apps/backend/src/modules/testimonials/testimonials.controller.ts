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
  type AdminTestimonialView,
  type CreateTestimonialInput,
  createTestimonialSchema,
  CreateTestimonialSwaggerDto,
  type ListAdminTestimonialsQueryInput,
  listAdminTestimonialsQuerySchema,
  type PublicTestimonialView,
  testimonialUuidParamSchema,
  type UpdateTestimonialInput,
  updateTestimonialSchema,
  UpdateTestimonialSwaggerDto,
} from './testimonials.schemas.js';
import { TestimonialsService } from './testimonials.service.js';

@ApiTags('Testimonials')
@Controller('api/v1/testimonials')
export class PublicTestimonialsController {
  constructor(private readonly testimonialsService: TestimonialsService) {}

  @Get()
  @ApiOperation({
    summary:
      'List published & consent-documented testimonials ordered by displayOrder',
  })
  @ApiResponse({ status: 200, description: 'Published testimonials' })
  async listPublicTestimonials(): Promise<PublicTestimonialView[]> {
    return this.testimonialsService.listPublicTestimonials();
  }
}

@ApiTags('Testimonials')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/testimonials')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class AdminTestimonialsController {
  constructor(private readonly testimonialsService: TestimonialsService) {}

  @Get()
  @RequirePermissions('content:read_draft')
  @ApiOperation({ summary: 'List all testimonials (paginated)' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'status', required: false, enum: ContentStatus })
  @ApiQuery({
    name: 'consentDocumented',
    required: false,
    enum: ['true', 'false'],
  })
  @ApiResponse({ status: 200, description: 'Paginated testimonials list' })
  async listAdminTestimonials(
    @Query(new ZodValidationPipe(listAdminTestimonialsQuerySchema))
    query: ListAdminTestimonialsQueryInput,
  ) {
    return this.testimonialsService.listAdminTestimonials(query);
  }

  @Get(':id')
  @RequirePermissions('content:read_draft')
  @ApiOperation({ summary: 'Get testimonial detail by ID' })
  @ApiResponse({ status: 200, description: 'Testimonial found' })
  async getAdminTestimonial(
    @Param('id', new ZodValidationPipe(testimonialUuidParamSchema)) id: string,
  ): Promise<AdminTestimonialView> {
    return this.testimonialsService.getAdminTestimonialById(id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('content:write')
  @ApiOperation({ summary: 'Create a new draft testimonial' })
  @ApiBody({ type: CreateTestimonialSwaggerDto })
  @ApiResponse({ status: 201, description: 'Draft testimonial created' })
  async createTestimonial(
    @Body(new ZodValidationPipe(createTestimonialSchema))
    body: CreateTestimonialInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminTestimonialView> {
    return this.testimonialsService.createTestimonial(
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Patch(':id')
  @RequirePermissions('content:write')
  @ApiOperation({ summary: 'Update testimonial details or consent documentation' })
  @ApiBody({ type: UpdateTestimonialSwaggerDto })
  @ApiResponse({ status: 200, description: 'Testimonial updated' })
  async updateTestimonial(
    @Param('id', new ZodValidationPipe(testimonialUuidParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateTestimonialSchema))
    body: UpdateTestimonialInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminTestimonialView> {
    return this.testimonialsService.updateTestimonial(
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
    summary: 'Publish testimonial (requires consentDocumented=true)',
  })
  @ApiResponse({ status: 200, description: 'Testimonial published' })
  @ApiResponse({ status: 400, description: 'Consent documentation required' })
  async publishTestimonial(
    @Param('id', new ZodValidationPipe(testimonialUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminTestimonialView> {
    return this.testimonialsService.publishTestimonial(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post(':id/unpublish')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('content:publish')
  @ApiOperation({ summary: 'Unpublish testimonial and revalidate cache' })
  @ApiResponse({ status: 200, description: 'Testimonial unpublished' })
  async unpublishTestimonial(
    @Param('id', new ZodValidationPipe(testimonialUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminTestimonialView> {
    return this.testimonialsService.unpublishTestimonial(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Delete(':id')
  @RequirePermissions('content:delete')
  @ApiOperation({ summary: 'Soft-delete a testimonial' })
  @ApiResponse({ status: 200, description: 'Testimonial deleted' })
  async deleteTestimonial(
    @Param('id', new ZodValidationPipe(testimonialUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<{ deleted: true; id: string }> {
    return this.testimonialsService.deleteTestimonial(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }
}
