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
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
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
  type CreateEmailCampaignInput,
  createEmailCampaignSchema,
  type GuardianEmailReadinessQuery,
  guardianEmailReadinessQuerySchema,
  type ListEmailCampaignsQuery,
  listEmailCampaignsQuerySchema,
  type ListEmailDeliveryLogsQuery,
  listEmailDeliveryLogsQuerySchema,
  type ResendEmailDeliveryInput,
  resendEmailDeliverySchema,
  uuidParamSchema,
} from './dto/finance-email.dto.js';
import { FinanceEmailService } from './finance-email.service.js';

@ApiTags('Admin Finance Email Campaigns (Step 64)')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin/finance')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class FinanceEmailController {
  constructor(private readonly financeEmailService: FinanceEmailService) {}

  @Get('campaigns')
  @RequirePermissions('finance:email:read')
  @ApiOperation({ summary: 'List guardian statement email campaigns' })
  async listCampaigns(
    @Query(new ZodValidationPipe(listEmailCampaignsQuerySchema))
    query: ListEmailCampaignsQuery,
  ) {
    return this.financeEmailService.listCampaigns(query);
  }

  @Get('settings/guardian-email-readiness')
  @RequirePermissions('finance:settings:manage')
  @ApiOperation({
    summary:
      'List paginated guardian email readiness across all active admissions with full-table KPI counts',
  })
  async getGuardianEmailReadiness(
    @Query(new ZodValidationPipe(guardianEmailReadinessQuerySchema))
    query: GuardianEmailReadinessQuery,
  ) {
    return this.financeEmailService.getGuardianEmailReadiness(query);
  }

  @Get('email-quota')
  @RequirePermissions('finance:email:read')
  @ApiOperation({
    summary:
      'Fetch live daily UTC outbound email quota status against Resend limit (default 90/day)',
  })
  async getDailyEmailQuota() {
    return this.financeEmailService.getDailyEmailQuotaStatus();
  }

  @Get('batches/:batchId/email-preview')
  @RequirePermissions('finance:email:read')
  @ApiOperation({
    summary:
      'Preview eligible verified vs excluded guardian recipients for an invoice batch',
  })
  async previewBatchRecipients(
    @Param('batchId', new ZodValidationPipe(uuidParamSchema)) batchId: string,
  ) {
    return this.financeEmailService.previewBatchRecipients(batchId);
  }

  @Post('campaigns')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('finance:email:send')
  @ApiOperation({
    summary:
      'Idempotently create a guardian statement email campaign from an invoice batch',
  })
  async createCampaign(
    @Body(new ZodValidationPipe(createEmailCampaignSchema))
    body: CreateEmailCampaignInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.financeEmailService.createCampaign(
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post('campaigns/:campaignId/send')
  @RequirePermissions('finance:email:send')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Dispatch GitHub Actions email worker for queued guardian deliveries in a campaign',
  })
  async sendCampaign(
    @Param('campaignId', new ZodValidationPipe(uuidParamSchema))
    campaignId: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.financeEmailService.sendCampaign(
      campaignId,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Delete('campaigns/:campaignId')
  @RequirePermissions('finance:email:send')
  @ApiOperation({
    summary:
      'Remove a queued (PENDING) email campaign and cancel its unsent delivery jobs from the queue',
  })
  async deleteQueuedCampaign(
    @Param('campaignId', new ZodValidationPipe(uuidParamSchema))
    campaignId: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.financeEmailService.deleteQueuedCampaign(
      campaignId,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Post('campaigns/:campaignId/retry-failed')
  @RequirePermissions('finance:jobs:retry')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Re-queue failed delivery jobs within an email campaign',
  })
  async retryFailed(
    @Param('campaignId', new ZodValidationPipe(uuidParamSchema))
    campaignId: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.financeEmailService.retryFailedCampaignDeliveries(
      campaignId,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Get('delivery-logs/queued-summary')
  @RequirePermissions('finance:email:read')
  @ApiOperation({
    summary:
      'Summarize currently queued PENDING/RETRY statement email jobs across campaigns',
  })
  async getQueuedDeliverySummary() {
    return this.financeEmailService.getQueuedDeliverySummary();
  }

  @Post('delivery-logs/drain-queued')
  @RequirePermissions('finance:email:send')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Dispatch email worker to drain all currently due PENDING/RETRY email jobs across campaigns',
  })
  async drainQueuedDeliveries(
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.financeEmailService.drainQueuedDeliveries(
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Get('delivery-logs')
  @RequirePermissions('finance:email:read')
  @ApiOperation({
    summary: 'List recipient-level statement email delivery logs',
  })
  async listDeliveryLogs(
    @Query(new ZodValidationPipe(listEmailDeliveryLogsQuerySchema))
    query: ListEmailDeliveryLogsQuery,
  ) {
    return this.financeEmailService.listDeliveryLogs(query);
  }

  @Post('deliveries/:deliveryId/resend')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('finance:email:resend')
  @ApiOperation({
    summary:
      'Authorize an audited manual resend by creating a new EmailDeliveryJob sequence',
  })
  async authorizeResend(
    @Param('deliveryId', new ZodValidationPipe(uuidParamSchema))
    deliveryId: string,
    @Body(new ZodValidationPipe(resendEmailDeliverySchema))
    body: ResendEmailDeliveryInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.financeEmailService.authorizeManualResend(
      deliveryId,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }
}
