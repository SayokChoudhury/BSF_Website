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
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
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
import {
  type TriggerDischargeSettlementInput,
  triggerDischargeSettlementSchema,
} from '../finance/dto/finance-statements.dto.js';
import { FinanceStatementsService } from '../finance/finance-statements.service.js';
import {
  MAX_MEDIA_UPLOAD_BYTES,
  type UploadedImageFile,
} from '../media/media.schemas.js';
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
  type UpdateGuardianEmailPreferencesInput,
  updateGuardianEmailPreferencesSchema,
  type VerifyGuardianEmailInput,
  verifyGuardianEmailSchema,
} from './dto/admissions.dto.js';

@ApiTags('Admin Admissions (Step 42B)')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/admissions')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class AdmissionsController {
  constructor(
    private readonly admissionsService: AdmissionsService,
    private readonly financeStatementsService: FinanceStatementsService,
  ) {}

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

  @Get('stats')
  @RequirePermissions('admission:read')
  @ApiOperation({
    summary:
      'Fetch aggregate patient counts (Current, Discharged, Total)',
  })
  async getAdmissionStats() {
    return this.admissionsService.getAdmissionStats();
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
  )
  @ApiOperation({
    summary:
      'Export complete patient admission details as Simple Text (.txt) or Word (.docx)',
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

  @Post(':patientName/photo')
  @RequirePermissions('admission:write')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_MEDIA_UPLOAD_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Upload and compress a patient photograph directly to S3 outside the Media Library',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  async uploadPatientPhoto(
    @Param('patientName', new ZodValidationPipe(patientNameParamSchema))
    patientName: string,
    @UploadedFile() file: UploadedImageFile | undefined,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.admissionsService.uploadPatientPhoto(
      patientName,
      file,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Delete(':patientName/photo')
  @RequirePermissions('admission:write')
  @ApiOperation({
    summary: 'Remove a stored patient photograph from S3 and admission record',
  })
  async deletePatientPhoto(
    @Param('patientName', new ZodValidationPipe(patientNameParamSchema))
    patientName: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.admissionsService.deletePatientPhoto(
      patientName,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post(':patientName/guardian-email/verify')
  @RequirePermissions('admission:guardian:verify')
  @ApiOperation({
    summary:
      'Manually verify or revoke a guardian email address for automated statement delivery',
  })
  async verifyGuardianEmail(
    @Param('patientName', new ZodValidationPipe(patientNameParamSchema))
    patientName: string,
    @Body(new ZodValidationPipe(verifyGuardianEmailSchema))
    body: VerifyGuardianEmailInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.admissionsService.verifyGuardianEmail(
      patientName,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Patch(':patientName/guardian-email/preferences')
  @RequirePermissions('admission:guardian:verify')
  @ApiOperation({
    summary:
      'Exclude or re-include a guardian email address from automated monthly statement delivery',
  })
  async updateGuardianEmailPreferences(
    @Param('patientName', new ZodValidationPipe(patientNameParamSchema))
    patientName: string,
    @Body(new ZodValidationPipe(updateGuardianEmailPreferencesSchema))
    body: UpdateGuardianEmailPreferencesInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.admissionsService.updateGuardianEmailPreferences(
      patientName,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post(':patientName/discharge-settlement')
  @RequirePermissions('finance:statements:generate')
  @ApiOperation({
    summary:
      'Generate an idempotent final discharge settlement statement and trigger off-VPS PDF worker',
  })
  async triggerDischargeSettlement(
    @Param('patientName', new ZodValidationPipe(patientNameParamSchema))
    patientName: string,
    @Body(new ZodValidationPipe(triggerDischargeSettlementSchema))
    body: TriggerDischargeSettlementInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.financeStatementsService.triggerDischargeSettlement(
      patientName,
      body,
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
