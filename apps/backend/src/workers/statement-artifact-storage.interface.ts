export const STATEMENT_ARTIFACT_STORAGE = Symbol(
  'STATEMENT_ARTIFACT_STORAGE',
);

export interface StatementArtifactObjectHead {
  exists: boolean;
  sizeBytes?: number;
  sha256Checksum?: string | null;
}

export interface StatementArtifactUploadInput {
  bucket: string;
  key: string;
  filePath: string;
  sha256Checksum: string;
  contentType: 'application/pdf';
}

export interface StatementArtifactObjectItem {
  key: string;
  lastModified?: Date;
  sizeBytes?: number;
}

/**
 * Pluggable object storage interface for Milestone 5/6 statement PDFs and patient photos.
 * Milestone 6 binds private Supabase S3 + HeadObject verification + patient photo reader.
 */
export interface StatementArtifactStorage {
  readonly defaultInvoiceBucket: string;
  buildStatementObjectKey(input: {
    environment: string;
    billingYearMonth: string | null;
    periodStart?: Date | string | null;
    periodEnd?: Date | string | null;
    periodType?: string | null;
    statementId: string;
    patientName?: string | null;
    patientId?: string | null;
    episodeSequence?: number | null;
    versionNumber: number;
    isFinalSettlement?: boolean;
  }): string;
  headStatementObject(
    bucket: string,
    key: string,
  ): Promise<StatementArtifactObjectHead>;
  uploadStatementPdfFile(input: StatementArtifactUploadInput): Promise<void>;
  deleteStatementObject?(bucket: string, key: string): Promise<void>;
  deleteAndVerifyStatementObject?(bucket: string, key: string): Promise<void>;
  listStatementObjects?(
    bucket: string,
    prefix: string,
  ): Promise<StatementArtifactObjectItem[]>;
  downloadStatementPdfBuffer?(bucket: string, key: string): Promise<Buffer>;
  fetchPatientPhotoDataUri?(
    patientPhotoKey: string | null,
    patientPhotoUrl: string | null,
  ): Promise<string | null>;
}

/**
 * Milestone 5 local/staging fallback adapter before Milestone 6 binds live Supabase S3
 * private bucket upload & verification. Records deterministic object coordinates cleanly
 * in worker metadata when no live S3 adapter is attached.
 */
export class DeferredStatementArtifactStorage
  implements StatementArtifactStorage
{
  readonly defaultInvoiceBucket = 'bsf-invoices-deferred';

  buildStatementObjectKey(input: {
    environment: string;
    billingYearMonth: string | null;
    periodStart?: Date | string | null;
    periodEnd?: Date | string | null;
    periodType?: string | null;
    statementId: string;
    patientName?: string | null;
    patientId?: string | null;
    episodeSequence?: number | null;
    versionNumber: number;
    isFinalSettlement?: boolean;
  }): string {
    const ymParts = input.billingYearMonth?.split('-') ?? [];
    const year = ymParts[0] || String(new Date().getUTCFullYear());
    const month =
      ymParts[1] || String(new Date().getUTCMonth() + 1).padStart(2, '0');
    const versionNum = Math.max(1, Math.trunc(input.versionNumber));
    if (input.patientName && input.patientId) {
      const safeName =
        input.patientName.trim().replace(/\s+/g, '_').replace(/[^A-Za-z0-9._-]/g, '_') ||
        'Patient';
      const safeId =
        input.patientId.trim().replace(/[^A-Za-z0-9._-]/g, '_') || 'ID';
      const epSegment =
        typeof input.episodeSequence === 'number' && input.episodeSequence > 0
          ? `/ep${String(input.episodeSequence)}`
          : '';
      let leaf: string;
      if (input.isFinalSettlement) {
        leaf = `discharge-settlement_v${String(versionNum)}.pdf`;
      } else if (
        (input.periodType === 'CUSTOM' || input.periodType === 'OVERALL') &&
        input.periodStart &&
        input.periodEnd
      ) {
        const startIso = (
          input.periodStart instanceof Date
            ? new Date(input.periodStart.getTime() + 330 * 60 * 1000)
            : new Date(new Date(input.periodStart).getTime() + 330 * 60 * 1000)
        )
          .toISOString()
          .slice(0, 10);
        const endIso = (
          input.periodEnd instanceof Date
            ? new Date(input.periodEnd.getTime() + 330 * 60 * 1000)
            : new Date(new Date(input.periodEnd).getTime() + 330 * 60 * 1000)
        )
          .toISOString()
          .slice(0, 10);
        const rangePrefix = input.periodType === 'OVERALL' ? 'overall' : 'custom';
        leaf = `${rangePrefix}-${startIso}_${endIso}_v${String(versionNum)}.pdf`;
      } else {
        leaf = `monthly-statement_v${String(versionNum)}.pdf`;
      }
      return `invoices/${input.environment}/${year}/${month}/${safeName}_${safeId}${epSegment}/${leaf}`;
    }
    return `invoices/${input.environment}/${year}/${month}/${input.statementId}/version-${String(versionNum)}.pdf`;
  }

  async headStatementObject(): Promise<StatementArtifactObjectHead> {
    return { exists: false };
  }

  async uploadStatementPdfFile(): Promise<void> {
    // Bound to live S3 in Milestone 6; noop allows worker pipeline verification prior to S3 wiring.
  }

  async downloadStatementPdfBuffer(): Promise<Buffer> {
    return Buffer.from('%PDF-1.4\n%DEFERRED\n%%EOF\n');
  }

  async fetchPatientPhotoDataUri(): Promise<string | null> {
    return null;
  }
}
