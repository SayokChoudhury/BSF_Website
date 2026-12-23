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
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiOperation,
  ApiProduces,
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
  EnquiryCategory,
  EnquiryStatus,
} from '../../generated/prisma/client.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import {
  type AdminEnquiryDetailView,
  type CreateEnquiryFollowUpDto,
  createEnquiryFollowUpSchema,
  CreateEnquiryFollowUpSwaggerDto,
  type EnquiryFollowUpView,
  enquiryUuidParamSchema,
  type ExportEnquiriesQueryDto,
  exportEnquiriesQuerySchema,
  type ListEnquiriesQueryDto,
  listEnquiriesQuerySchema,
  type StaffActorRef,
  type UpdateEnquiryDto,
  updateEnquirySchema,
  UpdateEnquirySwaggerDto,
} from './dto/admin-enquiries.dto.js';
import { EnquiriesService } from './enquiries.service.js';

@ApiTags('Admin Enquiries')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/enquiries')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class AdminEnquiriesController {
  constructor(private readonly enquiriesService: EnquiriesService) {}

  @Get()
  @RequirePermissions('enquiry:read')
  @ApiOperation({
    summary: 'Search and filter submitted enquiries (paginated)',
  })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'status', required: false, enum: EnquiryStatus })
  @ApiQuery({ name: 'category', required: false, enum: EnquiryCategory })
  @ApiQuery({ name: 'assignedTo', required: false })
  @ApiQuery({ name: 'fromDate', required: false, example: '2026-12-01' })
  @ApiQuery({ name: 'toDate', required: false, example: '2026-12-31' })
  @ApiResponse({ status: 200, description: 'Paginated enquiry list' })
  async listEnquiries(
    @Query(new ZodValidationPipe(listEnquiriesQuerySchema))
    query: ListEnquiriesQueryDto,
  ) {
    return this.enquiriesService.listAdminEnquiries(query);
  }

  @Get('assignees')
  @RequirePermissions('enquiry:read')
  @ApiOperation({
    summary: 'List active staff members permitted to handle enquiry assignments',
  })
  @ApiResponse({ status: 200, description: 'Assignable staff list' })
  async listAssignees(): Promise<StaffActorRef[]> {
    return this.enquiriesService.listAssignableStaff();
  }

  // Must remain declared before `@Get(':id')` so `/export` is not matched as `:id`.
  @Get('export')
  @RequirePermissions('enquiry:export')
  @ApiProduces(
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  )
  @ApiOperation({
    summary:
      'Stream filtered enquiries as a formatted Excel workbook (.xlsx)',
  })
  @ApiResponse({ status: 200, description: 'Excel (.xlsx) file stream' })
  async exportEnquiries(
    @Query(new ZodValidationPipe(exportEnquiriesQuerySchema))
    query: ExportEnquiriesQueryDto,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<StreamableFile> {
    const { filename, xlsxBuffer } =
      await this.enquiriesService.exportEnquiriesXlsx(
        query,
        actor,
        extractRequestClientInfo(request),
      );

    return new StreamableFile(xlsxBuffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="${filename}"`,
    });
  }

  @Get(':id')
  @RequirePermissions('enquiry:read')
  @ApiOperation({
    summary: 'Get single enquiry detail with follow-up timeline (audit-logged)',
  })
  @ApiResponse({ status: 200, description: 'Enquiry detail and follow-ups' })
  @ApiResponse({ status: 404, description: 'Enquiry not found' })
  async getEnquiry(
    @Param('id', new ZodValidationPipe(enquiryUuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminEnquiryDetailView> {
    return this.enquiriesService.getAdminEnquiryById(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Patch(':id')
  @RequirePermissions('enquiry:update')
  @ApiOperation({
    summary: 'Update enquiry status or assigned staff member (audit-logged)',
  })
  @ApiBody({ type: UpdateEnquirySwaggerDto })
  @ApiResponse({ status: 200, description: 'Enquiry updated' })
  async updateEnquiry(
    @Param('id', new ZodValidationPipe(enquiryUuidParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateEnquirySchema)) body: UpdateEnquiryDto,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<AdminEnquiryDetailView> {
    return this.enquiriesService.updateAdminEnquiry(
      id,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post(':id/follow-ups')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('enquiry:update')
  @ApiOperation({
    summary:
      'Append a confidential follow-up note and optionally transition enquiry status',
  })
  @ApiBody({ type: CreateEnquiryFollowUpSwaggerDto })
  @ApiResponse({ status: 201, description: 'Follow-up note recorded' })
  async addFollowUp(
    @Param('id', new ZodValidationPipe(enquiryUuidParamSchema)) id: string,
    @Body(new ZodValidationPipe(createEnquiryFollowUpSchema))
    body: CreateEnquiryFollowUpDto,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<{ followUp: EnquiryFollowUpView; enquiryStatus: string }> {
    return this.enquiriesService.addFollowUp(
      id,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }
}
