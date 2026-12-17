import { Injectable, NotFoundException } from '@nestjs/common';
import type { PatientFinancialTransaction } from '../../generated/prisma/client.js';
import { Prisma } from '../../generated/prisma/client.js';
import { buildDateRangeFilter } from '../../common/utils/date-range.util.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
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

    const created = await this.prisma.patientFinancialTransaction.create({
      data: {
        patientName: patient.patientName,
        transactionType: input.transactionType,
        category: input.category,
        currency: 'INR',
        transactionAmountInr: new Prisma.Decimal(
          input.transactionAmountInr.toFixed(2),
        ),
        transactionDate: parseTransactionDate(input.transactionDate),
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
        ...(input.transactionDate !== undefined
          ? { transactionDate: parseTransactionDate(input.transactionDate) }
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

  private async findPatientOrThrow(rawName: string) {
    const trimmed = rawName.trim();
    const patient = await this.prisma.patientAdmission.findUnique({
      where: { patientName: trimmed },
      select: {
        patientName: true,
        patientId: true,
        admissionDate: true,
        admissionStatus: true,
        assignedRoomBedNo: true,
        guardianEmail: true,
        guardianEmailVerified: true,
        statementEmailExcluded: true,
      },
    });
    if (!patient) {
      throw new NotFoundException(
        `Patient account "${trimmed}" was not found in Admission Details.`,
      );
    }
    return patient;
  }
}
