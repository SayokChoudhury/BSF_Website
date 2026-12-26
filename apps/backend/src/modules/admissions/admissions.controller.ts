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
  Res,
  StreamableFile,
  UploadedFile,
  UseFilters,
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
import type { Request, Response } from 'express';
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
import {
  AdmissionArchiveLockService,
  ArchiveOperationBusyFilter,
} from './admission-archive-lock.service.js';
import { AdmissionArchiveService } from './admission-archive.service.js';
import { AdmissionEpisodesService } from './admission-episodes.service.js';
import { AdmissionsService } from './admissions.service.js';
import { PatientDeletionService } from './patient-deletion.service.js';
import {
  type PermanentDeletePatientInput,
  permanentDeletePatientSchema,
} from './dto/patient-deletion.dto.js';
import {
  type CreateEpisodeInput,
  createEpisodeSchema,
  type DeleteEpisodeBodyInput,
  deleteEpisodeBodySchema,
  episodeUuidParamSchema,
  type ListEpisodesQuery,
  listEpisodesQuerySchema,
  patientIdParamSchema,
  type UpdateEpisodeInput,
  updateEpisodeSchema,
} from './dto/admission-episodes.dto.js';
import {
  type ArchiveAdmissionInput,
  archiveAdmissionSchema,
  archiveUuidParamSchema,
  type AdmissionExportQuery,
  admissionExportQuerySchema,
  type AdmissionSuggestionsQuery,
  admissionSuggestionsQuerySchema,
  type CreateAdmissionInput,
  createAdmissionSchema,
  type ListAdmissionArchivesQuery,
  listAdmissionArchivesQuerySchema,
  type ListAdmissionsQuery,
  listAdmissionsQuerySchema,
  type ListArchiveOperationsQuery,
  listArchiveOperationsQuerySchema,
  patientNameParamSchema,
  type RestoreAdmissionArchiveInput,
  restoreAdmissionArchiveSchema,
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
@UseFilters(ArchiveOperationBusyFilter)
export class AdmissionsController {
  constructor(
    private readonly admissionsService: AdmissionsService,
    private readonly financeStatementsService: FinanceStatementsService,
    private readonly admissionArchiveService: AdmissionArchiveService,
    private readonly admissionEpisodesService: AdmissionEpisodesService,
    private readonly admissionArchiveLock: AdmissionArchiveLockService,
    private readonly patientDeletionService: PatientDeletionService,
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

  // Declared before `:patientName` so `/episodes` routes are never captured as a patient name.
  @Get('episodes')
  @RequirePermissions('admission:read')
  @ApiOperation({
    summary:
      'List and search admission episodes across current, archived, and readmitted patients',
  })
  async listEpisodes(
    @Query(new ZodValidationPipe(listEpisodesQuerySchema))
    query: ListEpisodesQuery,
  ) {
    return this.admissionEpisodesService.listEpisodes(query);
  }

  @Post('episodes/sync-all')
  @RequirePermissions('admission:write')
  @ApiOperation({
    summary:
      'Backfill and sync previous admission history from active records and encrypted B2 archives into admission episodes',
  })
  async syncAllEpisodes(
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.admissionEpisodesService.syncAllEpisodes(
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Get('episodes/:episodeId')
  @RequirePermissions('admission:read')
  @ApiOperation({
    summary: 'Fetch full details and historical snapshot of a single admission episode',
  })
  async getEpisode(
    @Param('episodeId', new ZodValidationPipe(episodeUuidParamSchema))
    episodeId: string,
  ) {
    return this.admissionEpisodesService.getEpisodeById(episodeId);
  }

  @Patch('episodes/:episodeId')
  @RequirePermissions('admission:write')
  @ApiOperation({
    summary: 'Update an admission episode and synchronize related patient history',
  })
  async updateEpisode(
    @Param('episodeId', new ZodValidationPipe(episodeUuidParamSchema))
    episodeId: string,
    @Body(new ZodValidationPipe(updateEpisodeSchema))
    body: UpdateEpisodeInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.admissionEpisodesService.updateEpisodeById(
      episodeId,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Delete('episodes/:episodeId')
  @RequirePermissions('admission:write')
  @ApiOperation({
    summary:
      'Delete an admission episode and cascade its linked data (returns 202 if post-commit cleanup is pending; deleting the only remaining episode requires admission:delete and exact-name confirmation)',
  })
  async deleteEpisode(
    @Param('episodeId', new ZodValidationPipe(episodeUuidParamSchema))
    episodeId: string,
    @Body(new ZodValidationPipe(deleteEpisodeBodySchema))
    body: DeleteEpisodeBodyInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.admissionEpisodesService.deleteEpisodeById(
      episodeId,
      actor,
      extractRequestClientInfo(request),
      body,
    );
    if (result.cleanupPending) {
      response.status(HttpStatus.ACCEPTED);
    }
    return result;
  }

  @Get('patients/:patientId/episodes')
  @RequirePermissions('admission:read')
  @ApiOperation({
    summary:
      'Fetch all chronological admission episodes for a patient (current, archived, or readmitted)',
  })
  async listPatientEpisodes(
    @Param('patientId', new ZodValidationPipe(patientIdParamSchema))
    patientId: string,
  ) {
    return this.admissionEpisodesService.listPatientEpisodes(patientId);
  }

  @Post('patients/:patientId/episodes')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('admission:write')
  @ApiOperation({
    summary: 'Add a previous/historical admission episode for any patient',
  })
  async createPatientEpisode(
    @Param('patientId', new ZodValidationPipe(patientIdParamSchema))
    patientId: string,
    @Body(new ZodValidationPipe(createEpisodeSchema))
    body: CreateEpisodeInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.admissionEpisodesService.createPatientEpisode(
      patientId,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post('patients/:patientId/episodes/sync')
  @RequirePermissions('admission:write')
  @ApiOperation({
    summary:
      'Sync previous admission history and archive sidecars into admission episodes for a single patient',
  })
  async syncPatientEpisodes(
    @Param('patientId', new ZodValidationPipe(patientIdParamSchema))
    patientId: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.admissionEpisodesService.syncPatientEpisodes(
      patientId,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post('patients/:patientId/permanent-delete')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('admission:delete')
  @ApiOperation({
    summary:
      'Permanently delete an entire patient record (admission, episodes, archives, financial ledger, PDFs, photos) with zero-trace verification',
  })
  async permanentlyDeletePatient(
    @Param('patientId', new ZodValidationPipe(patientIdParamSchema))
    patientId: string,
    @Body(new ZodValidationPipe(permanentDeletePatientSchema))
    body: PermanentDeletePatientInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.patientDeletionService.permanentlyDeletePatient(
      patientId,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  // Declared before `:patientName` so `/archive-operations` and `/archives` routes are never captured as a patient name.
  @Get('archive-operations')
  @RequirePermissions('admission:archive:read')
  @ApiOperation({
    summary:
      'List searchable, filterable Archive & Restore Operation History records',
  })
  async listArchiveOperations(
    @Query(new ZodValidationPipe(listArchiveOperationsQuerySchema))
    query: ListArchiveOperationsQuery,
  ) {
    return this.admissionArchiveService.listArchiveOperations(query);
  }

  @Get('archive-operations/:operationId')
  @RequirePermissions('admission:archive:read')
  @ApiOperation({
    summary: 'Fetch details for a single Archive & Restore Operation entry',
  })
  async getArchiveOperationDetail(
    @Param('operationId', new ZodValidationPipe(archiveUuidParamSchema))
    operationId: string,
  ) {
    return this.admissionArchiveService.getArchiveOperationById(operationId);
  }

  // Declared before `:patientName` so `/archives` routes are never captured as a patient name.
  @Get('archives')
  @RequirePermissions('admission:archive:read')
  @ApiOperation({
    summary: 'List archived patient admissions indexed from private B2 storage',
  })
  async listArchives(
    @Query(new ZodValidationPipe(listAdmissionArchivesQuerySchema))
    query: ListAdmissionArchivesQuery,
  ) {
    return this.admissionArchiveService.listArchives(query);
  }

  // Declared before `:archiveId` so `/archives/lock-status` is never captured as an archive UUID.
  @Get('archives/lock-status')
  @RequirePermissions('admission:archive:read')
  @ApiOperation({
    summary:
      'Inspect authoritative PostgreSQL advisory lock status for active archive/restore mutations (zero PII)',
  })
  async getArchiveLockStatus() {
    return this.admissionArchiveLock.getStatus();
  }

  @Get('archives/:archiveId/finance-ledger')
  @RequirePermissions('admission:archive:read', 'finance:read')
  @ApiOperation({
    summary:
      'Decrypt and view the read-only archived finance ledger (finance-ledger.json.enc) in memory without modifying PostgreSQL',
  })
  async getArchivedFinanceLedger(
    @Param('archiveId', new ZodValidationPipe(archiveUuidParamSchema))
    archiveId: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.admissionArchiveService.getArchivedFinanceLedger(
      archiveId,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Get('archives/:archiveId')
  @RequirePermissions('admission:archive:read')
  @ApiOperation({
    summary:
      'Decrypt and view a read-only archived patient dossier in memory without modifying PostgreSQL',
  })
  async viewArchiveDossier(
    @Param('archiveId', new ZodValidationPipe(archiveUuidParamSchema))
    archiveId: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.admissionArchiveService.viewArchiveDossier(
      archiveId,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post('archives/:archiveId/restore')
  @RequirePermissions('admission:archive:restore')
  @ApiOperation({
    summary:
      'Verify SHA-256 + AES-GCM archive, restore dossier to PostgreSQL, and clean up private B2 archive after verification (returns 202 if B2 cleanup is still pending)',
  })
  async restoreArchive(
    @Param('archiveId', new ZodValidationPipe(archiveUuidParamSchema))
    archiveId: string,
    @Body(new ZodValidationPipe(restoreAdmissionArchiveSchema))
    body: RestoreAdmissionArchiveInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.admissionArchiveService.restoreArchiveById(
      archiveId,
      actor,
      extractRequestClientInfo(request),
      body,
    );
    if ('b2CleanupPending' in result && result.b2CleanupPending) {
      response.status(HttpStatus.ACCEPTED);
    }
    return result;
  }

  @Post(':patientName/archive')
  @RequirePermissions('admission:write')
  @ApiOperation({
    summary:
      'Export Discharged patient dossier as encrypted .sql.zst.enc + JSON sidecar to private B2 and remove active row',
  })
  async archiveAdmission(
    @Param('patientName', new ZodValidationPipe(patientNameParamSchema))
    patientName: string,
    @Body(new ZodValidationPipe(archiveAdmissionSchema))
    body: ArchiveAdmissionInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.admissionArchiveService.archivePatientByName(
      patientName,
      body,
      actor,
      extractRequestClientInfo(request),
    );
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

  @Get(':patientName/photo')
  @RequirePermissions('admission:read')
  @ApiProduces('image/webp', 'image/jpeg', 'image/png')
  @ApiOperation({
    summary:
      'Stream a private patient photograph strictly behind RBAC authentication',
  })
  async getPatientPhoto(
    @Param('patientName', new ZodValidationPipe(patientNameParamSchema))
    patientName: string,
    @Req() request: Request,
  ): Promise<StreamableFile> {
    const { buffer, contentType } =
      await this.admissionsService.getPatientPhoto(patientName);
    request.res?.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(buffer, {
      type: contentType,
      disposition: 'inline',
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
