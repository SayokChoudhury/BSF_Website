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
import { SkipThrottle } from '@nestjs/throttler';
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
    tags: z
      .union([
        z.record(z.string(), z.string()),
        z.array(z.object({ name: z.string(), value: z.string() })),
      ])
      .optional(),
    bounce: z
      .object({
        message: z.string().optional(),
        type: z.string().optional(),
      })
      .optional(),
  }),
});

export function extractResendWebhookCategoryTag(
  tags:
    | Record<string, string>
    | Array<{ name: string; value: string }>
    | undefined,
): string | null {
  if (!tags) return null;
  if (Array.isArray(tags)) {
    const match = tags.find((t) => t.name.trim().toLowerCase() === 'category');
    return match ? match.value.trim().toLowerCase() : null;
  }
  for (const [key, value] of Object.entries(tags)) {
    if (key.trim().toLowerCase() === 'category' && typeof value === 'string') {
      return value.trim().toLowerCase();
    }
  }
  return null;
}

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
  // Allow provider email.failed events to transition in-flight or accepted/sent
  // deliveries to FAILED, without ever regressing terminal DELIVERED/BOUNCED/CANCELLED.
  if (
    next === EmailDeliveryStatus.FAILED &&
    current !== EmailDeliveryStatus.DELIVERED
  ) {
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
  @SkipThrottle()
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

    const now = new Date();
    const WEBHOOK_RETRY_WINDOW_MS = 5 * 60 * 1000;
    const categoryTag = extractResendWebhookCategoryTag(data.tags);
    const isStatementTagged = categoryTag === 'statement';
    // Only return 503 for unmatched events that are BOTH explicitly tagged as
    // statement emails AND have a valid timestamp within the 5-minute retry window.
    // Non-statement or untagged emails on a shared Resend account (and events lacking
    // created_at) acknowledge 200 immediately to prevent Svix retry storms.
    const isRecentStatementEvent =
      isStatementTagged &&
      validEventTime !== null &&
      now.getTime() - validEventTime.getTime() < WEBHOOK_RETRY_WINDOW_MS;

    const job = await this.prisma.emailDeliveryJob.findFirst({
      where: { providerMessageId: data.email_id },
      select: {
        id: true,
        campaignId: true,
        patientAccountId: true,
        patientName: true,
        deliveryStatus: true,
        deliveredAt: true,
      },
    });

    if (!job) {
      if (isRecentStatementEvent) {
        // Worker may still be committing providerMessageId; return 503 WITHOUT persisting
        // webhookEvent so Svix retries delivery cleanly.
        throw new ServiceUnavailableException(
          'Email delivery job not yet matched; retry webhook shortly.',
        );
      }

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
              ...(!isStatementTagged ? { ignored: true } : {}),
            };
          }
          throw err;
        }
      }
      return {
        received: true,
        duplicate: false,
        matched: false,
        updated: false,
        ...(!isStatementTagged ? { ignored: true } : {}),
      };
    }

    const executeWebhookTx = async (
      tx: Pick<
        PrismaService,
        | 'webhookEvent'
        | 'emailDeliveryJob'
        | 'emailCampaign'
        | 'patientFinanceProfile'
        | 'patientAdmission'
      > & {
        $executeRaw?: PrismaService['$executeRaw'];
      },
    ): Promise<{
      duplicate: boolean;
      updated: boolean;
      syncedInsideTx: boolean;
    }> => {
      // Replay / duplicate-event protection enforced via unique event_id constraint.
      if (typeof tx.webhookEvent?.create === 'function') {
        try {
          await tx.webhookEvent.create({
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
            return { duplicate: true, updated: false, syncedInsideTx: false };
          }
          throw err;
        }
      }

      const freshJob =
        typeof tx.emailDeliveryJob?.findFirst === 'function'
          ? await tx.emailDeliveryJob.findFirst({
              where: { id: job.id },
              select: {
                id: true,
                campaignId: true,
                patientAccountId: true,
                patientName: true,
                deliveryStatus: true,
              },
            })
          : job;
      const targetJob = freshJob ?? job;

      let nextStatus: EmailDeliveryStatus | null = null;
      let updateData: Record<string, unknown> = {};
      let shouldExcludeEmail = false;
      let excludeReason = '';

      if (type === 'email.sent') {
        nextStatus = EmailDeliveryStatus.SENT;
        updateData = { deliveryStatus: EmailDeliveryStatus.SENT };
      } else if (type === 'email.delivered') {
        nextStatus = EmailDeliveryStatus.DELIVERED;
        updateData = {
          deliveryStatus: EmailDeliveryStatus.DELIVERED,
          deliveredAt: validEventTime ?? now,
          failureReason: null,
        };
      } else if (type === 'email.failed') {
        nextStatus = EmailDeliveryStatus.FAILED;
        const safeReason = (
          data.bounce?.message?.trim() ||
          'Provider webhook reported email.failed.'
        ).slice(0, 300);
        updateData = {
          deliveryStatus: EmailDeliveryStatus.FAILED,
          failureReason: safeReason,
        };
      } else if (
        type === 'email.bounced' ||
        type === 'email.complained' ||
        type === 'email.suppressed'
      ) {
        nextStatus = EmailDeliveryStatus.BOUNCED;
        const safeReason = (
          data.bounce?.message?.trim() ||
          `Provider webhook reported ${type}.`
        ).slice(0, 300);
        updateData = {
          deliveryStatus: EmailDeliveryStatus.BOUNCED,
          failureReason: safeReason,
        };
        const isPermanentBounce =
          type === 'email.bounced' &&
          data.bounce?.type?.trim().toLowerCase() === 'permanent';
        if (type === 'email.complained' || isPermanentBounce) {
          shouldExcludeEmail = true;
          excludeReason =
            type === 'email.complained'
              ? 'Auto-excluded: guardian email complaint received.'
              : 'Auto-excluded: permanent hard bounce reported by email provider.';
        }
      }

      let didUpdate = false;
      if (
        nextStatus &&
        canTransitionEmailDeliveryStatus(targetJob.deliveryStatus, nextStatus)
      ) {
        if (typeof tx.emailDeliveryJob.updateMany === 'function') {
          const allowedPreviousStatuses = Object.values(
            EmailDeliveryStatus,
          ).filter((status) =>
            canTransitionEmailDeliveryStatus(status, nextStatus),
          );
          const res = await tx.emailDeliveryJob.updateMany({
            where: {
              id: targetJob.id,
              deliveryStatus: { in: allowedPreviousStatuses },
            },
            data: updateData,
          });
          didUpdate = res.count === 1;
        } else {
          await tx.emailDeliveryJob.update({
            where: { id: targetJob.id },
            data: updateData,
          });
          didUpdate = true;
        }
      }

      if (shouldExcludeEmail) {
        const reasonText = excludeReason.slice(0, 300);
        if (
          targetJob.patientAccountId &&
          typeof tx.patientFinanceProfile?.updateMany === 'function'
        ) {
          await tx.patientFinanceProfile.updateMany({
            where: { id: targetJob.patientAccountId },
            data: {
              statementEmailExcluded: true,
              statementEmailExclusionReason: reasonText,
            },
          });
        }
        if (typeof tx.patientAdmission?.updateMany === 'function') {
          const admissionWhere = targetJob.patientAccountId
            ? { patientAccountId: targetJob.patientAccountId }
            : { patientName: targetJob.patientName };
          await tx.patientAdmission.updateMany({
            where: admissionWhere,
            data: {
              statementEmailExcluded: true,
              statementEmailExclusionReason: reasonText,
            },
          });
        }
      }

      let syncedInsideTx = false;
      if (
        didUpdate &&
        typeof tx.emailDeliveryJob?.findMany === 'function' &&
        typeof tx.emailCampaign?.update === 'function'
      ) {
        await this.syncCampaignCounters(job.campaignId, tx);
        syncedInsideTx = true;
      }

      return { duplicate: false, updated: didUpdate, syncedInsideTx };
    };

    const result =
      typeof this.prisma.$transaction === 'function'
        ? await this.prisma.$transaction(async (tx) => executeWebhookTx(tx))
        : await executeWebhookTx(this.prisma);

    if (result.duplicate) {
      return {
        received: true,
        duplicate: true,
        matched: false,
        updated: false,
      };
    }

    if (result.updated) {
      if (!result.syncedInsideTx) {
        await this.syncCampaignCounters(job.campaignId, this.prisma);
      }
      this.logger.log(
        `Processed Resend webhook type=${type} deliveryJobId=${job.id} campaignId=${job.campaignId}`,
      );
    }

    return {
      received: true,
      duplicate: false,
      matched: true,
      updated: result.updated,
    };
  }

  private async syncCampaignCounters(
    campaignId: string,
    db: Pick<PrismaService, 'emailDeliveryJob' | 'emailCampaign'> & {
      $executeRaw?: PrismaService['$executeRaw'];
    },
  ): Promise<void> {
    if (typeof db.$executeRaw === 'function') {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`bsf_email_campaign:${campaignId}`}))`;
    }
    const jobs = await db.emailDeliveryJob.findMany({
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

    await db.emailCampaign.update({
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
