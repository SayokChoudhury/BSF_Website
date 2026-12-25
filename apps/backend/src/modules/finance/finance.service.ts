import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { PatientFinancialTransaction } from '../../generated/prisma/client.js';
import { Prisma } from '../../generated/prisma/client.js';
import { buildDateRangeFilter } from '../../common/utils/date-range.util.js';
import { MailerService } from '../../infrastructure/mailer/mailer.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import { resolveEpisodeIdForTransactionDate } from '../admissions/admission-episodes.util.js';
import type {
  CreateFinanceTransactionInput,
  FinanceTransactionView,
  ListFinanceQuery,
  PatientFinanceSummaryView,
  UpdateFinanceTransactionInput,
} from './dto/finance.dto.js';
import {
  computeFinanceSummary,
  resolveFinanceStatusState,
} from './finance-summary.util.js';
import { buildFinanceWorkbookXlsx } from './finance-xlsx-export.util.js';

function parseTransactionDate(raw: string): Date {
  return new Date(raw.length === 10 ? `${raw}T00:00:00.000Z` : raw);
}

function mapTransaction(
  row: PatientFinancialTransaction & {
    patient?: { patientId: string } | null;
  },
): FinanceTransactionView {
  return {
    id: row.id,
    patientName: row.patientName,
    ...(row.patient?.patientId ? { patientId: row.patient.patientId } : {}),
    ...(row.episodeId !== undefined ? { episodeId: row.episodeId } : {}),
    transactionType: row.transactionType,
    category: row.category,
    currency: 'INR',
    transactionAmountInr: Number(row.transactionAmountInr.toString()),
    transactionDate: row.transactionDate.toISOString(),
    transactionReason: row.transactionReason,
    paymentMethod: row.paymentMethod,
    referenceNo: row.referenceNo,
    status: row.status,
    isSettled: row.isSettled,
    settledAt: row.settledAt?.toISOString() ?? null,
    cancelledOrRefundedAt: row.cancelledOrRefundedAt?.toISOString() ?? null,
    statusNote: row.statusNote,
    createdById: row.createdById,
    updatedById: row.updatedById,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Manages Step 42B INR financial transactions linked to Patient Accounts
 * (`patient_admissions.patient_name`), ledger summaries, and Excel CSV export.
 */
@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
    @Optional() @Inject(MailerService) private readonly mailer?: MailerService,
  ) {}

  async listTransactions(query: ListFinanceQuery): Promise<{
    items: FinanceTransactionView[];
    summary: PatientFinanceSummaryView;
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const patientName = query.patientName?.trim();
    const search = query.search?.trim();
    const dateRange = buildDateRangeFilter(query.fromDate, query.toDate);
    const where: Prisma.PatientFinancialTransactionWhereInput = {
      ...(patientName ? { patientName } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.transactionType ? { transactionType: query.transactionType } : {}),
      ...(query.paymentMethod ? { paymentMethod: query.paymentMethod } : {}),
      ...(dateRange ? { transactionDate: dateRange } : {}),
      ...(search
        ? {
            OR: [
              { patientName: { contains: search, mode: 'insensitive' } },
              { transactionReason: { contains: search, mode: 'insensitive' } },
              { referenceNo: { contains: search, mode: 'insensitive' } },
              {
                patient: {
                  patientId: { contains: search, mode: 'insensitive' },
                },
              },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total, allForSummary] = await this.prisma.$transaction([
      this.prisma.patientFinancialTransaction.findMany({
        where,
        include: {
          patient: { select: { patientId: true } },
        },
        orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.patientFinancialTransaction.count({ where }),
      this.prisma.patientFinancialTransaction.findMany({
        where,
        select: {
          transactionType: true,
          transactionAmountInr: true,
          status: true,
        },
      }),
    ]);

    return {
      items: rows.map(mapTransaction),
      summary: computeFinanceSummary(allForSummary),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      },
    };
  }

  async getPatientFinanceDashboard(patientName: string): Promise<{
    patient: {
      patientName: string;
      patientId: string;
      admissionDate: string;
      admissionStatus: string;
      assignedRoomBedNo: string | null;
      guardianEmail: string | null;
      guardianEmailVerified: boolean;
      statementEmailExcluded: boolean;
    };
    summary: PatientFinanceSummaryView;
    transactions: FinanceTransactionView[];
  }> {
    const patient = await this.findPatientOrThrow(patientName);
    const transactions =
      await this.prisma.patientFinancialTransaction.findMany({
        where: { patientName: patient.patientName },
        orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
      });

    return {
      patient: {
        patientName: patient.patientName,
        patientId: patient.patientId,
        admissionDate: patient.admissionDate.toISOString().slice(0, 10),
        admissionStatus: patient.admissionStatus,
        assignedRoomBedNo: patient.assignedRoomBedNo,
        guardianEmail: patient.guardianEmail,
        guardianEmailVerified: patient.guardianEmailVerified,
        statementEmailExcluded: patient.statementEmailExcluded,
      },
      summary: computeFinanceSummary(transactions),
      transactions: transactions.map((row) =>
        mapTransaction({ ...row, patient: { patientId: patient.patientId } }),
      ),
    };
  }

  async createTransaction(
    input: CreateFinanceTransactionInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<FinanceTransactionView> {
    const patient = await this.findPatientOrThrow(input.patientName);
    const statusState = resolveFinanceStatusState({
      status: input.status,
      isSettled: input.isSettled,
    });

    const parsedDate = parseTransactionDate(input.transactionDate);
    const patientAccountId =
      'id' in patient && typeof patient.id === 'string' ? patient.id : null;
    const episodeId = await this.resolveEpisodeIdForAccount(
      patientAccountId,
      parsedDate,
    );

    const created = await this.prisma.patientFinancialTransaction.create({
      data: {
        patientName: patient.patientName,
        ...(patientAccountId ? { patientAccountId } : {}),
        ...(episodeId ? { episodeId } : {}),
        transactionType: input.transactionType,
        category: input.category,
        currency: 'INR',
        transactionAmountInr: new Prisma.Decimal(
          input.transactionAmountInr.toFixed(2),
        ),
        transactionDate: parsedDate,
        transactionReason: input.transactionReason.trim(),
        paymentMethod: input.paymentMethod ?? null,
        referenceNo: input.referenceNo ?? null,
        status: statusState.status,
        isSettled: statusState.isSettled,
        settledAt: statusState.settledAt,
        cancelledOrRefundedAt: statusState.cancelledOrRefundedAt,
        statusNote: input.statusNote ?? null,
        createdById: actor.id,
        updatedById: actor.id,
      },
      include: {
        patient: { select: { patientId: true } },
      },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_TRANSACTION_CREATED',
      resourceType: 'PATIENT_FINANCE_TRANSACTION',
      resourceId: created.id,
      metadata: {
        patientId: patient.patientId,
        transactionType: created.transactionType,
        category: created.category,
        status: created.status,
        currency: 'INR',
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapTransaction(created);
  }

  async updateTransaction(
    id: string,
    input: UpdateFinanceTransactionInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<FinanceTransactionView> {
    const existing = await this.prisma.patientFinancialTransaction.findUnique({
      where: { id },
      include: { patient: { select: { patientId: true } } },
    });

    if (!existing) {
      throw new NotFoundException(`Financial transaction "${id}" not found.`);
    }

    const shouldUpdateStatus =
      input.status !== undefined || input.isSettled !== undefined;
    const resolvedStatus = shouldUpdateStatus
      ? resolveFinanceStatusState({
          status: input.status,
          isSettled: input.isSettled,
        })
      : null;

    const nextTransactionDate =
      input.transactionDate !== undefined
        ? parseTransactionDate(input.transactionDate)
        : undefined;
    const nextEpisodeId =
      nextTransactionDate !== undefined
        ? await this.resolveEpisodeIdForAccount(
            existing.patientAccountId ?? null,
            nextTransactionDate,
          )
        : undefined;

    const updated = await this.prisma.patientFinancialTransaction.update({
      where: { id: existing.id },
      data: {
        ...(input.transactionType !== undefined
          ? { transactionType: input.transactionType }
          : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.transactionAmountInr !== undefined
          ? {
              transactionAmountInr: new Prisma.Decimal(
                input.transactionAmountInr.toFixed(2),
              ),
            }
          : {}),
        ...(nextTransactionDate !== undefined
          ? { transactionDate: nextTransactionDate, episodeId: nextEpisodeId }
          : {}),
        ...(input.transactionReason !== undefined
          ? { transactionReason: input.transactionReason.trim() }
          : {}),
        ...(input.paymentMethod !== undefined
          ? { paymentMethod: input.paymentMethod }
          : {}),
        ...(input.referenceNo !== undefined
          ? { referenceNo: input.referenceNo }
          : {}),
        ...(input.statusNote !== undefined ? { statusNote: input.statusNote } : {}),
        ...(resolvedStatus
          ? {
              status: resolvedStatus.status,
              isSettled: resolvedStatus.isSettled,
              settledAt: resolvedStatus.settledAt,
              cancelledOrRefundedAt: resolvedStatus.cancelledOrRefundedAt,
            }
          : {}),
        updatedById: actor.id,
      },
      include: { patient: { select: { patientId: true } } },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_TRANSACTION_UPDATED',
      resourceType: 'PATIENT_FINANCE_TRANSACTION',
      resourceId: updated.id,
      metadata: {
        patientId: updated.patient.patientId,
        previousStatus: existing.status,
        newStatus: updated.status,
        updatedFields: Object.keys(input),
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapTransaction(updated);
  }

  async deleteTransaction(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.prisma.patientFinancialTransaction.findUnique({
      where: { id },
      include: { patient: { select: { patientId: true } } },
    });
    if (!existing) {
      throw new NotFoundException(`Financial transaction "${id}" was not found.`);
    }

    await this.prisma.patientFinancialTransaction.delete({ where: { id } });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_TRANSACTION_DELETED',
      resourceType: 'PATIENT_FINANCE_TRANSACTION',
      resourceId: id,
      metadata: {
        patientId: existing.patient.patientId,
        transactionType: existing.transactionType,
        amountInr: existing.transactionAmountInr.toString(),
        status: existing.status,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return { deleted: true, id };
  }

  async exportPatientFinanceWorkbook(
    patientName: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{ filename: string; workbookBuffer: Buffer }> {
    const dashboard = await this.getPatientFinanceDashboard(patientName);

    const currentDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
    }).format(new Date());

    const workbookBuffer = buildFinanceWorkbookXlsx({
      patient: dashboard.patient,
      summary: dashboard.summary,
      transactions: dashboard.transactions,
      statementDate: currentDate,
    });

    const safeName =
      dashboard.patient.patientName
        .trim()
        .replace(/[\\/:*?"<>|;\r\n]+/g, '_')
        .replace(/\s+/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 80) || 'Patient';

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_HISTORY_EXPORTED',
      resourceType: 'PATIENT_FINANCE_TRANSACTION',
      resourceId: dashboard.patient.patientId,
      metadata: {
        patientId: dashboard.patient.patientId,
        exportedCount: dashboard.transactions.length,
        currency: 'INR',
        format: 'xlsx',
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      filename: `${safeName}_Finance_${currentDate}.xlsx`,
      workbookBuffer,
    };
  }

  async getPatientsFinanceOverview(): Promise<{
    summary: {
      activeCount: number;
      activeDueCount: number;
      activeDueTotalInr: number;
      activeAdvanceCount: number;
      activeAdvanceTotalInr: number;
      activeSettledCount: number;
      dischargedOutstandingCount: number;
      dischargedOutstandingTotalInr: number;
      totalOutstandingCount: number;
      totalOutstandingInr: number;
      totalPatientsCount: number;
    };
    activePatients: Array<{
      patientName: string;
      patientId: string;
      admissionStatus: string;
      admissionDate: string;
      dischargeDate: string | null;
      guardianName: string | null;
      guardianPhoneNumber: string | null;
      guardianEmail: string | null;
      guardianEmailVerified: boolean;
      balanceState: 'DUE' | 'ADVANCE' | 'SETTLED';
      outstandingInr: number;
      advanceInr: number;
      completedPaidInr: number;
      pendingCount: number;
    }>;
    dischargedOutstandingPatients: Array<{
      patientName: string;
      patientId: string;
      admissionStatus: string;
      admissionDate: string;
      dischargeDate: string | null;
      guardianName: string | null;
      guardianPhoneNumber: string | null;
      guardianEmail: string | null;
      guardianEmailVerified: boolean;
      balanceState: 'DUE' | 'ADVANCE' | 'SETTLED';
      outstandingInr: number;
      advanceInr: number;
      completedPaidInr: number;
      pendingCount: number;
    }>;
    outstandingPatients: Array<{
      patientName: string;
      patientId: string;
      admissionStatus: string;
      admissionDate: string;
      dischargeDate: string | null;
      guardianName: string | null;
      guardianPhoneNumber: string | null;
      guardianEmail: string | null;
      guardianEmailVerified: boolean;
      balanceState: 'DUE' | 'ADVANCE' | 'SETTLED';
      outstandingInr: number;
      advanceInr: number;
      completedPaidInr: number;
      pendingCount: number;
    }>;
    allPatientsForReport: Array<{
      patientName: string;
      patientId: string;
      admissionStatus: string;
      guardianName: string | null;
      guardianPhoneNumber: string | null;
      outstandingInr: number;
      advanceInr: number;
      balanceState: 'DUE' | 'ADVANCE' | 'SETTLED';
    }>;
  }> {
    const selectFields = {
      patientName: true,
      patientId: true,
      admissionStatus: true,
      admissionDate: true,
      dischargeDate: true,
      guardianName: true,
      guardianPhoneNumber: true,
      guardianEmail: true,
      guardianEmailVerified: true,
      transactions: {
        select: {
          transactionType: true,
          transactionAmountInr: true,
          status: true,
        },
      },
    } as const;

    // Query decoupled PatientFinanceProfile first so discharged/archived patients remain visible after B2 archival;
    // gracefully fall back to patientAdmission if an isolated test mock only defines patientAdmission.
    const patients = await (this.prisma.patientFinanceProfile?.findMany
      ? this.prisma.patientFinanceProfile.findMany({
          select: selectFields,
          orderBy: [{ patientName: 'asc' }],
        })
      : this.prisma.patientAdmission.findMany({
          select: selectFields,
          orderBy: [{ patientName: 'asc' }],
        }));

    type OverviewRow = {
      patientName: string;
      patientId: string;
      admissionStatus: string;
      admissionDate: string;
      dischargeDate: string | null;
      guardianName: string | null;
      guardianPhoneNumber: string | null;
      guardianEmail: string | null;
      guardianEmailVerified: boolean;
      balanceState: 'DUE' | 'ADVANCE' | 'SETTLED';
      outstandingInr: number;
      advanceInr: number;
      completedPaidInr: number;
      pendingCount: number;
    };

    const activePatients: OverviewRow[] = [];
    const dischargedOutstandingPatients: OverviewRow[] = [];
    const outstandingPatients: OverviewRow[] = [];
    const allRows: OverviewRow[] = [];

    let activeDueCount = 0;
    let activeDueTotalInr = 0;
    let activeAdvanceCount = 0;
    let activeAdvanceTotalInr = 0;
    let activeSettledCount = 0;
    let dischargedOutstandingTotalInr = 0;

    for (const p of patients) {
      const ledger = computeFinanceSummary(p.transactions);
      const balanceState: 'DUE' | 'ADVANCE' | 'SETTLED' =
        ledger.balanceDueInr > 0
          ? 'DUE'
          : ledger.advanceInr > 0
            ? 'ADVANCE'
            : 'SETTLED';

      const row: OverviewRow = {
        patientName: p.patientName,
        patientId: p.patientId,
        admissionStatus: p.admissionStatus || 'Admitted',
        admissionDate: p.admissionDate.toISOString().slice(0, 10),
        dischargeDate: p.dischargeDate?.toISOString().slice(0, 10) ?? null,
        guardianName: p.guardianName?.trim() || null,
        guardianPhoneNumber: p.guardianPhoneNumber?.trim() || null,
        guardianEmail: p.guardianEmail,
        guardianEmailVerified: p.guardianEmailVerified,
        balanceState,
        outstandingInr: ledger.balanceDueInr,
        advanceInr: ledger.advanceInr,
        completedPaidInr: ledger.completedPaidInr,
        pendingCount: ledger.pendingCount,
      };
      allRows.push(row);

      if (ledger.balanceDueInr > 0) {
        outstandingPatients.push(row);
      }

      const normalizedStatus = (p.admissionStatus || 'Admitted')
        .trim()
        .toLowerCase();
      const isDischarged = normalizedStatus === 'discharged';

      if (isDischarged) {
        if (ledger.balanceDueInr > 0) {
          dischargedOutstandingPatients.push(row);
          dischargedOutstandingTotalInr += ledger.balanceDueInr;
        }
      } else {
        activePatients.push(row);
        if (balanceState === 'DUE') {
          activeDueCount += 1;
          activeDueTotalInr += ledger.balanceDueInr;
        } else if (balanceState === 'ADVANCE') {
          activeAdvanceCount += 1;
          activeAdvanceTotalInr += ledger.advanceInr;
        } else {
          activeSettledCount += 1;
        }
      }
    }

    const roundTwo = (n: number) => Math.round(n * 100) / 100;
    const sortByDueThenName = (a: OverviewRow, b: OverviewRow) =>
      b.outstandingInr - a.outstandingInr ||
      b.advanceInr - a.advanceInr ||
      a.patientName.localeCompare(b.patientName);

    activePatients.sort(sortByDueThenName);
    dischargedOutstandingPatients.sort(sortByDueThenName);
    outstandingPatients.sort(sortByDueThenName);
    allRows.sort(sortByDueThenName);

    return {
      summary: {
        activeCount: activePatients.length,
        activeDueCount,
        activeDueTotalInr: roundTwo(activeDueTotalInr),
        activeAdvanceCount,
        activeAdvanceTotalInr: roundTwo(activeAdvanceTotalInr),
        activeSettledCount,
        dischargedOutstandingCount: dischargedOutstandingPatients.length,
        dischargedOutstandingTotalInr: roundTwo(dischargedOutstandingTotalInr),
        totalOutstandingCount:
          activeDueCount + dischargedOutstandingPatients.length,
        totalOutstandingInr: roundTwo(
          activeDueTotalInr + dischargedOutstandingTotalInr,
        ),
        totalPatientsCount: patients.length,
      },
      activePatients,
      dischargedOutstandingPatients,
      outstandingPatients,
      allPatientsForReport: allRows.map((r) => ({
        patientName: r.patientName,
        patientId: r.patientId,
        admissionStatus: r.admissionStatus,
        guardianName: r.guardianName,
        guardianPhoneNumber: r.guardianPhoneNumber,
        outstandingInr: r.outstandingInr,
        advanceInr: r.advanceInr,
        balanceState: r.balanceState,
      })),
    };
  }

  async emailSuperAdminFinanceOverview(
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
    options?: { duesOnly?: boolean },
  ) {
    if (!this.mailer) {
      throw new BadRequestException('Email service is not configured.');
    }

    const cooldownMinutes = 5;
    const cooldownCutoff = new Date(Date.now() - cooldownMinutes * 60_000);
    if (this.prisma.auditLog?.findFirst) {
      const recentSend = await this.prisma.auditLog.findFirst({
        where: {
          action: 'FINANCE_OVERVIEW_REPORT_EMAILED',
          createdAt: { gte: cooldownCutoff },
        },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      if (recentSend) {
        const remainingSeconds = Math.max(
          1,
          Math.ceil(
            (recentSend.createdAt.getTime() + cooldownMinutes * 60_000 - Date.now()) /
              1000,
          ),
        );
        throw new ConflictException(
          `Finance overview report was already emailed recently. Please wait ${String(Math.ceil(remainingSeconds / 60))} minute(s) before resending.`,
        );
      }
    }

    const overview = await this.getPatientsFinanceOverview();
    const superAdmins = await this.prisma.adminUser.findMany({
      where: {
        isActive: true,
        roleAssignments: { some: { role: { name: 'SUPER_ADMIN' } } },
      },
      select: { email: true },
    });

    const duesOnly = options?.duesOnly === true;
    const rowsToSend = duesOnly
      ? overview.allPatientsForReport.filter((r) => r.outstandingInr > 0)
      : overview.allPatientsForReport;

    const nowIst = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date());

    let delivery: {
      recipients: string[];
      provider: 'resend' | 'smtp';
      messageIds: string[];
    };
    try {
      delivery = await this.mailer.sendSuperAdminFinanceOverviewEmail({
        recipients: superAdmins.map((u) => u.email),
        generatedAtIst: nowIst,
        rows: rowsToSend,
        duesOnly,
        summary: {
          activeCount: overview.summary.activeCount,
          activeDueCount: overview.summary.activeDueCount,
          activeDueTotalInr: overview.summary.activeDueTotalInr,
          activeAdvanceTotalInr: overview.summary.activeAdvanceTotalInr,
          dischargedOutstandingCount:
            overview.summary.dischargedOutstandingCount,
          dischargedOutstandingTotalInr:
            overview.summary.dischargedOutstandingTotalInr,
          totalOutstandingCount: overview.summary.totalOutstandingCount,
          totalOutstandingInr: overview.summary.totalOutstandingInr,
        },
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      throw new BadRequestException(
        `Failed to send Super Admin finance overview email: ${msg}`,
      );
    }

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_OVERVIEW_REPORT_EMAILED',
      resourceType: 'PATIENT_FINANCE_OVERVIEW',
      resourceId: actor.id,
      metadata: {
        duesOnly,
        recipientCount: delivery.recipients.length,
        totalPatientsReported: rowsToSend.length,
        activeDueCount: overview.summary.activeDueCount,
        dischargedOutstandingCount:
          overview.summary.dischargedOutstandingCount,
        totalOutstandingInr: overview.summary.totalOutstandingInr,
        provider: delivery.provider,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      sent: true,
      duesOnly,
      recipients: delivery.recipients,
      provider: delivery.provider,
      messageIds: delivery.messageIds,
      totalPatientsReported: rowsToSend.length,
      summary: overview.summary,
    };
  }

  private async resolveEpisodeIdForAccount(
    patientAccountId: string | null,
    transactionDate: Date,
  ): Promise<string | null> {
    if (
      !patientAccountId ||
      typeof this.prisma.admissionEpisode?.findMany !== 'function'
    ) {
      return null;
    }
    const episodes = await this.prisma.admissionEpisode.findMany({
      where: { patientAccountId },
      select: {
        id: true,
        admissionDate: true,
        dischargeDate: true,
        episodeSequence: true,
      },
      orderBy: [{ admissionDate: 'asc' }, { episodeSequence: 'asc' }],
    });
    return resolveEpisodeIdForTransactionDate(transactionDate, episodes);
  }

  private async findPatientOrThrow(rawName: string) {
    const trimmed = rawName.trim();
    const selectFields = {
      patientName: true,
      patientId: true,
      admissionDate: true,
      admissionStatus: true,
      assignedRoomBedNo: true,
      guardianEmail: true,
      guardianEmailVerified: true,
      statementEmailExcluded: true,
    } as const;
    const patient = await (this.prisma.patientFinanceProfile?.findUnique
      ? this.prisma.patientFinanceProfile.findUnique({
          where: { patientName: trimmed },
          select: { id: true, ...selectFields },
        })
      : this.prisma.patientAdmission.findUnique({
          where: { patientName: trimmed },
          select: selectFields,
        }));
    if (!patient) {
      throw new NotFoundException(
        `Patient account "${trimmed}" was not found in Patient Finance Profiles or Admission Details.`,
      );
    }
    return patient;
  }
}
