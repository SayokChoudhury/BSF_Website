import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { AuthGuard } from '../../common/guards/auth.guard.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { RbacPermissionsGuard } from '../../common/guards/rbac.guard.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { extractRequestClientInfo } from '../../common/utils/request-client.util.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import { uuidParamSchema } from './dto/finance-email.dto.js';
import {
  type AdHocStatementPreviewInput,
  adHocStatementPreviewSchema,
  type GenerateStatementInput,
  generateStatementSchema,
  type ListBatchesQuery,
  listBatchesQuerySchema,
  type ListStatementsQuery,
  listStatementsQuerySchema,
  type RegenerateStatementInput,
  regenerateStatementSchema,
  type TriggerMonthlyBatchInput,
  triggerMonthlyBatchSchema,
} from './dto/finance-statements.dto.js';
import { FinanceStatementsService } from './finance-statements.service.js';

@ApiTags('Admin Finance Statements & Batches (Step 64)')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/finance')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class FinanceStatementsController {
  constructor(
    private readonly statementsService: FinanceStatementsService,
  ) {}

  @Get('statements')
  @RequirePermissions('finance:statements:read')
  @ApiOperation({
    summary: 'List patient financial statements and their immutable versions',
  })
  async listStatements(
    @Query(new ZodValidationPipe(listStatementsQuerySchema))
    query: ListStatementsQuery,
  ) {
    return this.statementsService.listStatements(query);
  }

  @Post('statements/ad-hoc-preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('finance:statements:read')
  @ApiOperation({
    summary:
      'Render an instant unstored SF-REP-04 HTML preview/print view for custom, current, previous, or overall patient finance periods',
  })
  async previewAdHocStatement(
    @Body(new ZodValidationPipe(adHocStatementPreviewSchema))
    body: AdHocStatementPreviewInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.statementsService.buildAdHocPreview(
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post('statements/generate')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('finance:statements:generate')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Queue a single-patient archived PDF statement job and optionally trigger GitHub Actions worker',
  })
  async generateStatement(
    @Body(new ZodValidationPipe(generateStatementSchema))
    body: GenerateStatementInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.statementsService.generateSingleStatement(
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post('statements/:id/regenerate')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('finance:statements:regenerate')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Create an audited new immutable statement version (v+1) and queue PDF regeneration',
  })
  async regenerateStatement(
    @Param('id', new ZodValidationPipe(uuidParamSchema)) id: string,
    @Body(new ZodValidationPipe(regenerateStatementSchema))
    body: RegenerateStatementInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.statementsService.regenerateStatement(
      id,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Get('statements/:id/preview')
  @RequirePermissions('finance:statements:read')
  @ApiOperation({
    summary: 'Render SF-REP-04 HTML preview and JSON snapshot for a statement',
  })
  async previewStoredStatement(
    @Param('id', new ZodValidationPipe(uuidParamSchema)) id: string,
  ) {
    return this.statementsService.previewStoredStatement(id);
  }

  @Get('statements/:id/download-url')
  @RequirePermissions('finance:statements:download')
  @ApiOperation({
    summary:
      'Mint a short-lived [60-300s] private Supabase S3 presigned URL to download a ready PDF statement',
  })
  async downloadStatementUrl(
    @Param('id', new ZodValidationPipe(uuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.statementsService.mintStatementDownloadUrl(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Get('batches')
  @RequirePermissions('finance:statements:read')
  @ApiOperation({ summary: 'List scheduled and manual statement batches' })
  async listBatches(
    @Query(new ZodValidationPipe(listBatchesQuerySchema))
    query: ListBatchesQuery,
  ) {
    return this.statementsService.listBatches(query);
  }

  @Get('batches/:batchId')
  @RequirePermissions('finance:statements:read')
  @ApiOperation({
    summary: 'Inspect detailed invoice jobs within a statement batch',
  })
  async getBatchDetail(
    @Param('batchId', new ZodValidationPipe(uuidParamSchema)) batchId: string,
  ) {
    return this.statementsService.getBatchDetail(batchId);
  }

  @Post('batches/monthly')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('finance:statements:generate')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Manually ensure the previous calendar month batch idempotently and dispatch GitHub PDF worker',
  })
  async triggerMonthlyBatch(
    @Body(new ZodValidationPipe(triggerMonthlyBatchSchema))
    body: TriggerMonthlyBatchInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.statementsService.triggerMonthlyBatch(
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post('batches/:batchId/retry-failed')
  @RequirePermissions('finance:jobs:retry')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Reset failed jobs within a batch back to PENDING and dispatch GitHub PDF worker',
  })
  async retryFailedBatch(
    @Param('batchId', new ZodValidationPipe(uuidParamSchema)) batchId: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.statementsService.retryFailedBatchJobs(
      batchId,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Delete('batches/:batchId')
  @RequirePermissions('finance:statements:generate')
  @ApiOperation({
    summary:
      'Delete any non-COMPLETED invoice batch (PENDING, PROCESSING, FAILED, PARTIAL_FAILURE, CANCELLED) and clean up uncompleted jobs',
  })
  async deletePendingBatch(
    @Param('batchId', new ZodValidationPipe(uuidParamSchema)) batchId: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.statementsService.deletePendingBatch(
      batchId,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Delete('statements/:id')
  @RequirePermissions('finance:statements:generate')
  @ApiOperation({
    summary:
      'Remove an issued or pending statement ledger entry and its stored PDFs cleanly (returns 202 if PDF cleanup is pending)',
  })
  async deleteStatement(
    @Param('id', new ZodValidationPipe(uuidParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.statementsService.deleteStatement(
      id,
      actor,
      extractRequestClientInfo(request),
    );
    if ('cleanupPending' in result && result.cleanupPending) {
      response.status(HttpStatus.ACCEPTED);
    }
    return result;
  }
}
