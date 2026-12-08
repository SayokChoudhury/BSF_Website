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
import { ApiCookieAuth, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../../common/decorators/require-permissions.decorator.js';
import { AuthGuard } from '../../common/guards/auth.guard.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { RbacPermissionsGuard } from '../../common/guards/rbac.guard.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { extractRequestClientInfo } from '../../common/utils/request-client.util.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import { AdmissionsService } from './admissions.service.js';
import {
  type AdmissionExportQuery,
  admissionExportQuerySchema,
  type AdmissionSuggestionsQuery,
  admissionSuggestionsQuerySchema,
  type CreateAdmissionInput,
  createAdmissionSchema,
  type ListAdmissionsQuery,
  listAdmissionsQuerySchema,
  patientNameParamSchema,
  type UpdateAdmissionInput,
  updateAdmissionSchema,
} from './dto/admissions.dto.js';

@ApiTags('Admin Admissions (Step 42B)')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/admissions')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class AdmissionsController {
  constructor(private readonly admissionsService: AdmissionsService) {}

  // Declared before `:patientName` so `/suggestions` is matched explicitly.
  @Get('suggestions')
  @RequireAnyPermission('admission:read', 'finance:read')
  @ApiOperation({
    summary:
      'Fetch bounded prefilled/auto-complete Patient Name suggestions from PostgreSQL',
  })
  async listSuggestions(
    @Query(new ZodValidationPipe(admissionSuggestionsQuerySchema))
    query: AdmissionSuggestionsQuery,
  ) {
    return this.admissionsService.listSuggestions(query);
  }

  @Get()
  @RequirePermissions('admission:read')
  @ApiOperation({ summary: 'List and search patient admission records' })
  async listAdmissions(
    @Query(new ZodValidationPipe(listAdmissionsQuerySchema))
    query: ListAdmissionsQuery,
  ) {
    return this.admissionsService.listAdmissions(query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('admission:write')
  @ApiOperation({ summary: 'Create a 6-section patient admission record' })
  async createAdmission(
    @Body(new ZodValidationPipe(createAdmissionSchema))
    body: CreateAdmissionInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.admissionsService.createAdmission(
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Get(':patientName/export')
  @RequirePermissions('admission:export')
  @ApiProduces(
    'text/plain',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'text/csv',
  )
  @ApiOperation({
    summary:
      'Export complete patient admission details as Simple Text (.txt), Word (.docx), or CSV',
  })
  async exportAdmission(
    @Param('patientName', new ZodValidationPipe(patientNameParamSchema))
    patientName: string,
    @Query(new ZodValidationPipe(admissionExportQuerySchema))
    query: AdmissionExportQuery,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<StreamableFile> {
    const { filename, contentType, buffer } =
      await this.admissionsService.exportAdmissionDocument(
        patientName,
        query,
        actor,
        extractRequestClientInfo(request),
      );

    return new StreamableFile(buffer, {
      type: contentType,
      disposition: `attachment; filename="${filename}"`,
    });
  }

  @Get(':patientName')
  @RequirePermissions('admission:read')
  @ApiOperation({ summary: 'Fetch complete 6-section patient admission record' })
  async getAdmission(
    @Param('patientName', new ZodValidationPipe(patientNameParamSchema))
    patientName: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.admissionsService.getAdmissionByName(
      patientName,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Patch(':patientName')
  @RequirePermissions('admission:write')
  @ApiOperation({ summary: 'Update patient admission fields by PATIENT_NAME' })
  async updateAdmission(
    @Param('patientName', new ZodValidationPipe(patientNameParamSchema))
    patientName: string,
    @Body(new ZodValidationPipe(updateAdmissionSchema))
    body: UpdateAdmissionInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.admissionsService.updateAdmissionByName(
      patientName,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }
}
