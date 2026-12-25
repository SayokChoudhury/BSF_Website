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
  created_at: z.string().optional(),
  data: z.object({
    email_id: z.string().min(1),
    bounce: z
      .object({
        message: z.string().optional(),
      })
      .optional(),
  }),
});

/**
 * Monotonic precedence order for email delivery states. Higher rank states
 * (DELIVERED, BOUNCED) cannot regress to earlier states (PENDING, ACCEPTED, SENT).
 * BOUNCED is terminal and cannot transition to DELIVERED.
 */
export const EMAIL_DELIVERY_STATUS_RANK: Readonly<
  Record<EmailDeliveryStatus, number>
> = {
  [EmailDeliveryStatus.PENDING]: 0,
  [EmailDeliveryStatus.PROCESSING]: 1,
  [EmailDeliveryStatus.CANCELLED]: 2,
  [EmailDeliveryStatus.FAILED]: 2,
  [EmailDeliveryStatus.ACCEPTED]: 3,
  [EmailDeliveryStatus.SENT]: 4,
  [EmailDeliveryStatus.DELIVERED]: 5,
  [EmailDeliveryStatus.BOUNCED]: 6,
};

export function canTransitionEmailDeliveryStatus(
  current: EmailDeliveryStatus,
  next: EmailDeliveryStatus,
): boolean {
  if (current === next) return false;
  if (
    current === EmailDeliveryStatus.BOUNCED ||
    current === EmailDeliveryStatus.CANCELLED
  ) {
    return false;
  }
  if (next === EmailDeliveryStatus.BOUNCED) {
    return true;
  }
  return EMAIL_DELIVERY_STATUS_RANK[next] > EMAIL_DELIVERY_STATUS_RANK[current];
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  return code === 'P2002';
}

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

    const eventId = svixId?.trim();
    if (!eventId) {
      throw new BadRequestException('Missing required svix-id webhook header.');
    }

    const { type, data, created_at } = parsed.data;
    const parsedEventTime = created_at ? new Date(created_at) : null;
    const validEventTime =
      parsedEventTime && !Number.isNaN(parsedEventTime.getTime())
        ? parsedEventTime
        : null;

    // Replay / duplicate-event protection enforced via unique event_id constraint.
    if (typeof this.prisma.webhookEvent?.create === 'function') {
      try {
        await this.prisma.webhookEvent.create({
          data: {
            provider: 'resend',
            eventId: eventId.slice(0, 200),
            eventType: type.slice(0, 100),
            providerMessageId: data.email_id.slice(0, 255),
            eventTimestamp: validEventTime,
          },
        });
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          return {
            received: true,
            duplicate: true,
            matched: false,
            updated: false,
          };
        }
        throw err;
      }
    }

    const job = await this.prisma.emailDeliveryJob.findFirst({
      where: { providerMessageId: data.email_id },
      select: {
        id: true,
        campaignId: true,
        deliveryStatus: true,
        deliveredAt: true,
      },
    });

    if (!job) {
      return { received: true, duplicate: false, matched: false, updated: false };
    }

    const now = new Date();
    let updated = false;

    if (
      type === 'email.sent' &&
      canTransitionEmailDeliveryStatus(
        job.deliveryStatus,
        EmailDeliveryStatus.SENT,
      )
    ) {
      await this.prisma.emailDeliveryJob.update({
        where: { id: job.id },
        data: { deliveryStatus: EmailDeliveryStatus.SENT },
      });
      updated = true;
    } else if (
      type === 'email.delivered' &&
      canTransitionEmailDeliveryStatus(
        job.deliveryStatus,
        EmailDeliveryStatus.DELIVERED,
      )
    ) {
      await this.prisma.emailDeliveryJob.update({
        where: { id: job.id },
        data: {
          deliveryStatus: EmailDeliveryStatus.DELIVERED,
          deliveredAt: validEventTime ?? now,
          failureReason: null,
        },
      });
      updated = true;
    } else if (
      (type === 'email.bounced' || type === 'email.complained') &&
      canTransitionEmailDeliveryStatus(
        job.deliveryStatus,
        EmailDeliveryStatus.BOUNCED,
      )
    ) {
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

    return { received: true, duplicate: false, matched: true, updated };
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
