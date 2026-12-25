import { z } from 'zod';

export const permanentDeletePatientSchema = z
  .object({
    confirmPatientName: z
      .string()
      .trim()
      .min(1, 'Type the exact Patient Full Name to confirm deletion.')
      .max(160),
    acknowledged: z.literal(true, {
      error:
        'You must explicitly acknowledge that permanent patient deletion cannot be undone.',
    }),
  })
  .strict();

export type PermanentDeletePatientInput = z.infer<
  typeof permanentDeletePatientSchema
>;

export interface PermanentDeletePatientResponse {
  deleted: true;
  verified: true;
  storageVerified: true;
  databaseVerified: true;
  deletedCounts: {
    admissions: number;
    financeProfiles: number;
    episodes: number;
    archiveIndexes: number;
    archiveOperations: number;
    financialTransactions: number;
    statements: number;
    statementVersions: number;
    invoiceJobs: number;
    emailDeliveries: number;
    webhookEvents: number;
  };
  storageDeletedCounts: {
    b2ArchiveObjects: number;
    b2ArchiveVersions: number;
    invoicePdfObjects: number;
    photoObjects: number;
  };
  batchesDeleted: number;
  batchesUpdated: number;
  campaignsDeleted: number;
  campaignsUpdated: number;
}
