import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { escapeCsvCell } from '../../common/utils/csv-export.util.js';
import { buildDateRangeFilter } from '../../common/utils/date-range.util.js';
import { Prisma } from '../../generated/prisma/client.js';
import { buildEnquiriesXlsxWorkbook } from './enquiries-xlsx-export.util.js';
import { MailerService } from '../../infrastructure/mailer/mailer.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import type {
  AdminEnquiryDetailView,
  AdminEnquiryListItemView,
  CreateEnquiryFollowUpDto,
  EnquiryFollowUpView,
  ExportEnquiriesQueryDto,
  ListEnquiriesQueryDto,
  StaffActorRef,
  UpdateEnquiryDto,
} from './dto/admin-enquiries.dto.js';
import type {
  CreateEnquiryDto,
  PublicEnquiryReceipt,
} from './dto/create-enquiry.dto.js';

export const DEFAULT_ENQUIRY_RETENTION_DAYS = 365;
export const DEFAULT_ENQUIRY_MAX_TERMINAL_ROWS = 500;
export const MIN_ENQUIRY_MAX_TERMINAL_ROWS = 10;
export const MAX_ENQUIRY_MAX_TERMINAL_ROWS = 50_000;
const MAX_REFERENCE_RETRIES = 5;

/**
 * Resolves the in-place FIFO cap for terminal (`RESOLVED` + `CLOSED`) enquiries.
 * Falls back to 500 when unset, non-integer, or outside `[10, 50_000]`.
 */
export function resolveEnquiryMaxTerminalRows(
  raw?: string | number | null,
): number {
  if (raw === undefined || raw === null) {
    return DEFAULT_ENQUIRY_MAX_TERMINAL_ROWS;
  }
  const str = String(raw).trim();
  if (str.length === 0) {
    return DEFAULT_ENQUIRY_MAX_TERMINAL_ROWS;
  }
  const parsed = Number(str);
  if (
    !Number.isInteger(parsed) ||
    parsed < MIN_ENQUIRY_MAX_TERMINAL_ROWS ||
    parsed > MAX_ENQUIRY_MAX_TERMINAL_ROWS
  ) {
    return DEFAULT_ENQUIRY_MAX_TERMINAL_ROWS;
  }
  return parsed;
}

function isTerminalEnquiryStatus(status: string): boolean {
  return status === 'RESOLVED' || status === 'CLOSED';
}

const STAFF_REF_SELECT = {
  id: true,
  email: true,
  fullName: true,
} satisfies Prisma.AdminUserSelect;

const ADMIN_ENQUIRY_LIST_INCLUDE = {
  assignedTo: { select: STAFF_REF_SELECT },
  _count: { select: { followUps: true } },
} satisfies Prisma.EnquiryInclude;

const ADMIN_ENQUIRY_DETAIL_INCLUDE = {
  assignedTo: { select: STAFF_REF_SELECT },
  _count: { select: { followUps: true } },
  followUps: {
    orderBy: { createdAt: 'desc' as const },
    include: {
      author: { select: STAFF_REF_SELECT },
    },
  },
} satisfies Prisma.EnquiryInclude;

type EnquiryListPayload = Prisma.EnquiryGetPayload<{
  include: typeof ADMIN_ENQUIRY_LIST_INCLUDE;
}>;

type EnquiryDetailPayload = Prisma.EnquiryGetPayload<{
  include: typeof ADMIN_ENQUIRY_DETAIL_INCLUDE;
}>;

export function formatEnquiryReferenceCode(
  year: number,
  sequenceNumber: number,
): string {
  const paddedSeq = String(sequenceNumber).padStart(6, '0');
  return `BSF-${year}-${paddedSeq}`;
}

export function extractReferenceSequence(referenceCode: string): number {
  const match = referenceCode.match(/^BSF-\d{4}-(\d+)$/);
  if (!match) {
    return 0;
  }
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function computeRetentionExpiry(
  submittedAt: Date,
  retentionDays = DEFAULT_ENQUIRY_RETENTION_DAYS,
): Date {
  return new Date(submittedAt.getTime() + retentionDays * 24 * 60 * 60 * 1000);
}

export { escapeCsvCell };

function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function mapListItem(row: EnquiryListPayload): AdminEnquiryListItemView {
  return {
    id: row.id,
    referenceCode: row.referenceCode,
    enquirerName: row.enquirerName,
    relationship: row.relationship,
    phone: row.phone,
    email: row.email,
    preferredContactMethod: row.preferredContactMethod,
    category: row.category,
    status: row.status,
    assignedToId: row.assignedToId,
    assignedTo: row.assignedTo,
    followUpCount: row._count.followUps,
    sourcePage: row.sourcePage,
    consentGiven: row.consentGiven,
    consentAt: row.consentAt.toISOString(),
    retentionExpiresAt: row.retentionExpiresAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapDetail(row: EnquiryDetailPayload): AdminEnquiryDetailView {
  return {
    ...mapListItem(row),
    message: row.message,
    followUps: row.followUps.map((followUp) => ({
      id: followUp.id,
      enquiryId: followUp.enquiryId,
      note: followUp.note,
      previousStatus: followUp.previousStatus,
      newStatus: followUp.newStatus,
      followUpDate: followUp.followUpDate?.toISOString() ?? null,
      createdAt: followUp.createdAt.toISOString(),
      author: followUp.author,
    })),
  };
}

const PENDING_ENQUIRY_STATUSES = [
  'NEW',
  'CONTACTED',
  'FOLLOW_UP_REQUIRED',
  'IN_PROGRESS',
] as const;

function buildAdminEnquiryWhere(
  filter: ExportEnquiriesQueryDto,
): Prisma.EnquiryWhereInput {
  const createdAtRange = buildDateRangeFilter(filter.fromDate, filter.toDate);

  return {
    deletedAt: null,
    ...(filter.status === 'PENDING'
      ? { status: { in: [...PENDING_ENQUIRY_STATUSES] } }
      : filter.status
        ? { status: filter.status }
        : {}),
    ...(filter.category ? { category: filter.category } : {}),
    ...(filter.assignedTo === 'unassigned'
      ? { assignedToId: null }
      : filter.assignedTo
        ? { assignedToId: filter.assignedTo }
        : {}),
    ...(createdAtRange ? { createdAt: createdAtRange } : {}),
    ...(filter.search
      ? {
          OR: [
            { enquirerName: { contains: filter.search, mode: 'insensitive' } },
            { phone: { contains: filter.search, mode: 'insensitive' } },
            {
              referenceCode: { contains: filter.search, mode: 'insensitive' },
            },
          ],
        }
      : {}),
  };
}

/**
 * Handles confidential enquiry intake, reference allocation, admin triage,
 * follow-up tracking, and sanitized CSV export.
 */
@Injectable()
export class EnquiriesService {
  private readonly logger = new Logger(EnquiriesService.name);
  private pruning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: MailerService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  /**
   * In-place FIFO retention cap for terminal (`RESOLVED` + `CLOSED`) enquiries:
   * counts only `RESOLVED` and `CLOSED` rows (active/open enquiries are never
   * counted or deleted). Whenever terminal rows exceed `ENQUIRY_MAX_RESOLVED_ROWS`
   * (default 500), deletes the oldest overflow rows immediately. Associated
   * `EnquiryFollowUp` rows are removed automatically via `ON DELETE CASCADE`.
   * Failure-safe so pruning never breaks enquiry intake or triage updates.
   */
  private async enforceMaxTerminalRowsCap(): Promise<void> {
    if (this.pruning || typeof this.prisma.$executeRaw !== 'function') {
      return;
    }
    this.pruning = true;
    try {
      const maxRows = resolveEnquiryMaxTerminalRows(
        process.env.ENQUIRY_MAX_RESOLVED_ROWS,
      );
      await this.prisma.$executeRaw`
        DELETE FROM "enquiries"
        WHERE "id" IN (
          SELECT "id"
          FROM "enquiries"
          WHERE "status" IN ('RESOLVED', 'CLOSED')
          ORDER BY "created_at" DESC, "id" DESC
          OFFSET ${maxRows}
        )
      `;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`In-place enquiry FIFO cap skipped: ${msg}`);
    } finally {
      this.pruning = false;
    }
  }

  async submitPublicEnquiry(
    input: CreateEnquiryDto,
  ): Promise<PublicEnquiryReceipt> {
    if (input.website && input.website.trim().length > 0) {
      throw new BadRequestException({
        code: 'SPAM_DETECTED',
        message: 'Enquiry submission rejected.',
      });
    }

    if (typeof this.prisma.websiteSetting?.findUnique === 'function') {
      const availabilityRow = await this.prisma.websiteSetting.findUnique({
        where: { key: 'site_availability' },
        select: { valueJson: true },
      });
      const val = availabilityRow?.valueJson;
      if (
        val &&
        typeof val === 'object' &&
        !Array.isArray(val) &&
        (val as Record<string, unknown>).maintenanceMode === true
      ) {
        throw new ServiceUnavailableException({
          code: 'SITE_UNDER_MAINTENANCE',
          message:
            'The website is temporarily under maintenance and online enquiries are paused. Please contact Bolpur Shanti Foundation directly by phone or email.',
        });
      }
    }

    const now = new Date();
    const year = now.getUTCFullYear();
    const prefix = `BSF-${year}-`;
    const retentionExpiresAt = computeRetentionExpiry(now);

    let createdRecord: { referenceCode: string; createdAt: Date } | null = null;

    for (let attempt = 0; attempt < MAX_REFERENCE_RETRIES; attempt += 1) {
      try {
        createdRecord = await this.prisma.$transaction(async (tx) => {
          const latest = await tx.enquiry.findFirst({
            where: {
              referenceCode: { startsWith: prefix },
            },
            orderBy: { referenceCode: 'desc' },
            select: { referenceCode: true },
          });

          const nextSequence =
            (latest ? extractReferenceSequence(latest.referenceCode) : 0) +
            1 +
            attempt;
          const referenceCode = formatEnquiryReferenceCode(year, nextSequence);

          return tx.enquiry.create({
            data: {
              referenceCode,
              enquirerName: input.enquirerName.trim(),
              relationship: input.relationship.trim(),
              phone: input.phone.trim(),
              email: input.email ?? null,
              preferredContactMethod: input.preferredContactMethod,
              category: input.category,
              message: input.message.trim(),
              consentGiven: true,
              consentAt: now,
              sourcePage: input.sourcePage?.trim() || null,
              retentionExpiresAt,
            },
            select: {
              referenceCode: true,
              createdAt: true,
            },
          });
        });
        break;
      } catch (error) {
        if (
          isUniqueConstraintViolation(error) &&
          attempt < MAX_REFERENCE_RETRIES - 1
        ) {
          continue;
        }
        throw error;
      }
    }

    if (!createdRecord) {
      throw new BadRequestException(
        'Unable to allocate an enquiry reference code. Please try again.',
      );
    }

    await this.mailer.sendNewEnquiryAlert(
      createdRecord.referenceCode,
      input.category,
    );

    await this.enforceMaxTerminalRowsCap();

    return {
      referenceCode: createdRecord.referenceCode,
      submittedAt: createdRecord.createdAt.toISOString(),
      message:
        'Thank you. Your enquiry has been received by Bolpur Shanti Foundation.',
    };
  }

  async listAssignableStaff(): Promise<StaffActorRef[]> {
    return this.prisma.adminUser.findMany({
      where: {
        deletedAt: null,
        isActive: true,
        roleAssignments: {
          some: {
            role: {
              rolePermissions: {
                some: {
                  permission: { code: 'enquiry:update' },
                },
              },
            },
          },
        },
      },
      select: {
        id: true,
        email: true,
        fullName: true,
      },
      orderBy: { fullName: 'asc' },
    });
  }

  async listAdminEnquiries(query: ListEnquiriesQueryDto): Promise<{
    data: AdminEnquiryListItemView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const where = buildAdminEnquiryWhere(query);
    const skip = (query.page - 1) * query.limit;

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.enquiry.findMany({
        where,
        include: ADMIN_ENQUIRY_LIST_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.enquiry.count({ where }),
    ]);

    return {
      data: rows.map(mapListItem),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  async getAdminEnquiryById(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminEnquiryDetailView> {
    const enquiry = await this.prisma.enquiry.findFirst({
      where: { id, deletedAt: null },
      include: ADMIN_ENQUIRY_DETAIL_INCLUDE,
    });

    if (!enquiry) {
      throw new NotFoundException('Enquiry not found.');
    }

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ENQUIRY_VIEWED',
      resourceType: 'ENQUIRY',
      resourceId: enquiry.id,
      metadata: {
        referenceCode: enquiry.referenceCode,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapDetail(enquiry);
  }

  async updateAdminEnquiry(
    id: string,
    input: UpdateEnquiryDto,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminEnquiryDetailView> {
    const existing = await this.prisma.enquiry.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, referenceCode: true, status: true, assignedToId: true },
    });

    if (!existing) {
      throw new NotFoundException('Enquiry not found.');
    }

    let assigneeRecord: { id: string; email: string; fullName: string } | null =
      null;
    if (input.assignedToId) {
      const assignee = await this.prisma.adminUser.findFirst({
        where: {
          id: input.assignedToId,
          deletedAt: null,
          isActive: true,
        },
        select: { id: true, email: true, fullName: true },
      });
      if (!assignee) {
        throw new BadRequestException(
          'Assigned staff account was not found or is inactive.',
        );
      }
      assigneeRecord = assignee;
    }

    const updated = await this.prisma.enquiry.update({
      where: { id: existing.id },
      data: {
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.assignedToId !== undefined
          ? { assignedToId: input.assignedToId }
          : {}),
      },
      include: ADMIN_ENQUIRY_DETAIL_INCLUDE,
    });

    const assigneeChanged =
      assigneeRecord !== null &&
      existing.assignedToId !== assigneeRecord.id;
    if (assigneeChanged && assigneeRecord) {
      await this.mailer.sendEnquiryAssignedEmail({
        to: assigneeRecord.email,
        assigneeName: assigneeRecord.fullName,
        referenceCode: updated.referenceCode,
        category: updated.category,
        status: updated.status,
        enquiryId: updated.id,
      });
    }

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ENQUIRY_UPDATED',
      resourceType: 'ENQUIRY',
      resourceId: updated.id,
      metadata: {
        referenceCode: updated.referenceCode,
        previousStatus: existing.status,
        newStatus: updated.status,
        previousAssignedToId: existing.assignedToId,
        assignedToId: updated.assignedToId,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (
      !isTerminalEnquiryStatus(existing.status) &&
      isTerminalEnquiryStatus(updated.status)
    ) {
      await this.enforceMaxTerminalRowsCap();
    }

    return mapDetail(updated);
  }

  async addFollowUp(
    id: string,
    input: CreateEnquiryFollowUpDto,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{
    followUp: EnquiryFollowUpView;
    enquiryStatus: string;
  }> {
    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.enquiry.findFirst({
        where: { id, deletedAt: null },
        select: { id: true, referenceCode: true, status: true },
      });

      if (!existing) {
        throw new NotFoundException('Enquiry not found.');
      }

      const nextStatus = input.newStatus ?? existing.status;

      const createdFollowUp = await tx.enquiryFollowUp.create({
        data: {
          enquiryId: existing.id,
          authorId: actor.id,
          note: input.note.trim(),
          previousStatus: existing.status,
          newStatus: input.newStatus ?? null,
          followUpDate: input.followUpDate ? new Date(input.followUpDate) : null,
        },
        include: {
          author: { select: STAFF_REF_SELECT },
        },
      });

      if (input.newStatus !== undefined && input.newStatus !== existing.status) {
        await tx.enquiry.update({
          where: { id: existing.id },
          data: { status: input.newStatus },
        });
      }

      return {
        enquiryId: existing.id,
        referenceCode: existing.referenceCode,
        previousStatus: existing.status,
        enquiryStatus: nextStatus,
        followUp: createdFollowUp,
      };
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ENQUIRY_FOLLOW_UP_ADDED',
      resourceType: 'ENQUIRY',
      resourceId: result.enquiryId,
      metadata: {
        referenceCode: result.referenceCode,
        followUpId: result.followUp.id,
        previousStatus: result.previousStatus,
        newStatus: result.enquiryStatus,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (
      !isTerminalEnquiryStatus(result.previousStatus) &&
      isTerminalEnquiryStatus(result.enquiryStatus)
    ) {
      await this.enforceMaxTerminalRowsCap();
    }

    return {
      enquiryStatus: result.enquiryStatus,
      followUp: {
        id: result.followUp.id,
        enquiryId: result.followUp.enquiryId,
        note: result.followUp.note,
        previousStatus: result.followUp.previousStatus,
        newStatus: result.followUp.newStatus,
        followUpDate: result.followUp.followUpDate?.toISOString() ?? null,
        createdAt: result.followUp.createdAt.toISOString(),
        author: result.followUp.author,
      },
    };
  }

  async exportEnquiriesCsv(
    filter: ExportEnquiriesQueryDto,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{ filename: string; csvContent: string }> {
    const where = buildAdminEnquiryWhere(filter);
    const rows = await this.prisma.enquiry.findMany({
      where,
      include: {
        assignedTo: { select: { email: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const header = [
      'Reference Code',
      'Status',
      'Category',
      'Enquirer Name',
      'Relationship',
      'Phone',
      'Email',
      'Preferred Contact',
      'Assigned To',
      'Source Page',
      'Consent Given',
      'Consent At',
      'Created At',
      'Message',
    ].join(',');

    const lines = rows.map((row) =>
      [
        row.referenceCode,
        row.status,
        row.category,
        row.enquirerName,
        row.relationship,
        row.phone,
        row.email ?? '',
        row.preferredContactMethod,
        row.assignedTo ? `${row.assignedTo.fullName} (${row.assignedTo.email})` : '',
        row.sourcePage ?? '',
        row.consentGiven ? 'true' : 'false',
        row.consentAt,
        row.createdAt,
        row.message,
      ]
        .map(escapeCsvCell)
        .join(','),
    );

    const csvContent = `${[header, ...lines].join('\r\n')}\r\n`;
    const dateStamp = new Date().toISOString().slice(0, 10);

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ENQUIRY_EXPORTED',
      resourceType: 'ENQUIRY',
      metadata: {
        exportedCount: rows.length,
        status: filter.status ?? null,
        category: filter.category ?? null,
        fromDate: filter.fromDate ?? null,
        toDate: filter.toDate ?? null,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      filename: `bsf-enquiries-${dateStamp}.csv`,
      csvContent,
    };
  }

  async exportEnquiriesXlsx(
    filter: ExportEnquiriesQueryDto,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{ filename: string; xlsxBuffer: Buffer }> {
    const where = buildAdminEnquiryWhere(filter);
    const rows = await this.prisma.enquiry.findMany({
      where,
      include: {
        assignedTo: { select: { email: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const filterParts: string[] = [];
    if (filter.status) filterParts.push(`Status=${filter.status}`);
    if (filter.category) filterParts.push(`Category=${filter.category}`);
    if (filter.search) filterParts.push(`Search="${filter.search}"`);
    if (filter.fromDate || filter.toDate) {
      filterParts.push(
        `Date=${filter.fromDate ?? 'start'} to ${filter.toDate ?? 'now'}`,
      );
    }

    const xlsxBuffer = buildEnquiriesXlsxWorkbook(
      rows.map((row) => ({
        referenceCode: row.referenceCode,
        status: row.status,
        category: row.category,
        enquirerName: row.enquirerName,
        relationship: row.relationship,
        phone: row.phone,
        email: row.email,
        preferredContactMethod: row.preferredContactMethod,
        assignedToLabel: row.assignedTo
          ? `${row.assignedTo.fullName} (${row.assignedTo.email})`
          : 'Unassigned',
        sourcePage: row.sourcePage,
        consentGiven: row.consentGiven,
        consentAt: row.consentAt,
        createdAt: row.createdAt,
        message: row.message,
      })),
      {
        exportedAt: new Date(),
        filterSummary: filterParts.length > 0 ? filterParts.join(', ') : 'All enquiries',
      },
    );

    const dateStamp = new Date().toISOString().slice(0, 10);

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ENQUIRY_EXPORTED',
      resourceType: 'ENQUIRY',
      metadata: {
        format: 'xlsx',
        exportedCount: rows.length,
        status: filter.status ?? null,
        category: filter.category ?? null,
        fromDate: filter.fromDate ?? null,
        toDate: filter.toDate ?? null,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      filename: `bsf-enquiries-${dateStamp}.xlsx`,
      xlsxBuffer,
    };
  }
}
