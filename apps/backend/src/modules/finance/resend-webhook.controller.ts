import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  type RawBodyRequest,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import {
  EmailCampaignStatus,
  EmailDeliveryStatus,
} from '../../generated/prisma/client.js';
import { MailConfigService } from '../../infrastructure/mailer/mail-config.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { resolveEmailCampaignStatus } from '../../workers/reconciliation.processor.js';
import { verifyResendWebhookSignature } from './resend-webhook.util.js';

const resendWebhookPayloadSchema = z.object({
  type: z.string().min(1),
  data: z.object({
    email_id: z.string().min(1),
    bounce: z
      .object({
        message: z.string().optional(),
      })
      .optional(),
  }),
});

@ApiTags('Email Webhooks (Step 64)')
@Controller('api/v1/webhooks/email')
export class ResendWebhookController {
  private readonly logger = new Logger(ResendWebhookController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailConfig: MailConfigService,
  ) {}

  @Post('resend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Signature-verified Resend delivery event webhook updating EmailDeliveryJob lifecycle',
  })
  async handleResendWebhook(
    @Req() request: RawBodyRequest<Request>,
    @Body() rawParsedBody: unknown,
    @Headers('svix-id') svixId: string | undefined,
    @Headers('svix-timestamp') svixTimestamp: string | undefined,
    @Headers('svix-signature') svixSignature: string | undefined,
  ) {
    const secret = this.mailConfig.resendWebhookSecret.trim();
    if (!secret) {
      throw new ServiceUnavailableException(
        'Resend webhook signing secret is not configured.',
      );
    }

    const rawBody =
      request.rawBody ??
      (typeof rawParsedBody === 'string'
        ? rawParsedBody
        : JSON.stringify(rawParsedBody ?? {}));

    verifyResendWebhookSignature({
      rawBody,
      svixId,
      svixTimestamp,
      svixSignature,
      secret,
    });

    const parsed = resendWebhookPayloadSchema.safeParse(rawParsedBody);
    if (!parsed.success) {
      throw new BadRequestException('Invalid Resend webhook event payload.');
    }

    const { type, data } = parsed.data;
    const job = await this.prisma.emailDeliveryJob.findFirst({
      where: { providerMessageId: data.email_id },
      select: {
        id: true,
        campaignId: true,
        deliveryStatus: true,
      },
    });

    if (!job) {
      return { received: true, matched: false };
    }

    const now = new Date();
    let updated = false;

    if (
      type === 'email.sent' &&
      job.deliveryStatus === EmailDeliveryStatus.ACCEPTED
    ) {
      await this.prisma.emailDeliveryJob.update({
        where: { id: job.id },
        data: { deliveryStatus: EmailDeliveryStatus.SENT },
      });
      updated = true;
    } else if (
      type === 'email.delivered' &&
      job.deliveryStatus !== EmailDeliveryStatus.BOUNCED
    ) {
      await this.prisma.emailDeliveryJob.update({
        where: { id: job.id },
        data: {
          deliveryStatus: EmailDeliveryStatus.DELIVERED,
          deliveredAt: now,
          failureReason: null,
        },
      });
      updated = true;
    } else if (type === 'email.bounced' || type === 'email.complained') {
      const safeReason = (
        data.bounce?.message?.trim() ||
        `Provider webhook reported ${type}.`
      ).slice(0, 300);
      await this.prisma.emailDeliveryJob.update({
        where: { id: job.id },
        data: {
          deliveryStatus: EmailDeliveryStatus.BOUNCED,
          failureReason: safeReason,
        },
      });
      updated = true;
    }

    if (updated) {
      await this.syncCampaignCounters(job.campaignId);
      this.logger.log(
        `Processed Resend webhook type=${type} deliveryJobId=${job.id} campaignId=${job.campaignId}`,
      );
    }

    return { received: true, matched: true, updated };
  }

  private async syncCampaignCounters(campaignId: string): Promise<void> {
    const jobs = await this.prisma.emailDeliveryJob.findMany({
      where: { campaignId },
      select: { deliveryStatus: true },
    });

    let pending = 0;
    let accepted = 0;
    let delivered = 0;
    let failed = 0;
    let bounced = 0;

    for (const j of jobs) {
      if (j.deliveryStatus === EmailDeliveryStatus.DELIVERED) delivered += 1;
      else if (j.deliveryStatus === EmailDeliveryStatus.BOUNCED) bounced += 1;
      else if (
        j.deliveryStatus === EmailDeliveryStatus.ACCEPTED ||
        j.deliveryStatus === EmailDeliveryStatus.SENT
      ) {
        accepted += 1;
      } else if (j.deliveryStatus === EmailDeliveryStatus.FAILED) failed += 1;
      else if (
        j.deliveryStatus === EmailDeliveryStatus.PENDING ||
        j.deliveryStatus === EmailDeliveryStatus.PROCESSING
      ) {
        pending += 1;
      }
    }

    const status = resolveEmailCampaignStatus({
      totalJobs: jobs.length,
      pending,
      acceptedOrDelivered: accepted + delivered,
      failedOrBounced: failed + bounced,
    });

    const isTerminal =
      status === EmailCampaignStatus.COMPLETED ||
      status === EmailCampaignStatus.PARTIAL_FAILURE ||
      status === EmailCampaignStatus.FAILED;

    await this.prisma.emailCampaign.update({
      where: { id: campaignId },
      data: {
        pendingCount: pending,
        acceptedCount: accepted,
        deliveredCount: delivered,
        failedCount: failed,
        bouncedCount: bounced,
        status,
        completedAt: isTerminal ? new Date() : null,
      },
    });
  }
}
