export interface AdmissionSuggestionView {
  patientName: string;
  patientId: string;
  admissionDate: string;
  admissionStatus: string;
  guardianEmail?: string | null;
  guardianEmailVerified?: boolean;
  statementEmailExcluded?: boolean;
  isArchived?: boolean;
}

export interface PatientAdmissionListItemView {
  patientName: string;
  patientId: string;
  fatherName: string | null;
  age: number | null;
  gender: string | null;
  admissionDate: string;
  patientMobileNumber: string | null;
  guardianName: string | null;
  guardianPhoneNumber: string | null;
  guardianEmail: string | null;
  guardianEmailVerified: boolean;
  statementEmailExcluded: boolean;
  patientPhotoUrl: string | null;
  admissionType: string | null;
  admissionStatus: string;
  mainAddiction: string | null;
  assignedCounsellor: string | null;
  assignedRoomBedNo: string | null;
  reasonForAdmission: string | null;
  needsDateReview?: boolean;
  dateReviewNote?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PreviousTreatmentPeriod {
  admissionDate: string;
  dischargeDate: string;
  totalTreatmentDays?: number | null;
  reasonForDischarge?: string | null;
}

export interface PatientAdmissionDetailView {
  patientName: string;
  patientId: string;
  fatherName: string | null;
  age: number | null;
  gender: string | null;
  dateOfBirth: string | null;
  patientMobileNumber: string | null;
  fullAddress: string | null;
  occupation: string | null;
  maritalStatus: string | null;
  guardianName: string | null;
  guardianPhoneNumber: string | null;
  guardianEmail: string | null;
  guardianEmailVerified: boolean;
  guardianEmailVerifiedAt: string | null;
  guardianEmailVerificationNote: string | null;
  statementEmailExcluded: boolean;
  statementEmailExclusionReason: string | null;
  lastSettledCutoffAt: string | null;
  needsDateReview?: boolean;
  dateReviewNote?: string | null;
  patientPhotoUrl: string | null;
  admissionDate: string;
  admissionTime: string | null;
  referredBy: string | null;
  admissionType: string | null;
  admissionStatus: string;
  mainAddiction: string | null;
  durationOfAddiction: string | null;
  previousRehabHistory: string | null;
  reasonForAdmission: string | null;
  assignedCounsellor: string | null;
  assignedRoomBedNo: string | null;
  alcoholConsumptionHistory: string | null;
  drugConsumptionHistory: string | null;
  substanceType: string | null;
  dailyConsumptionQuantity: string | null;
  consumptionFrequency: string | null;
  ageAtFirstUse: number | null;
  lastConsumptionDate: string | null;
  withdrawalSymptoms: string | null;
  previousRelapseHistory: string | null;
  familyAddictionHistory: string | null;
  previousMedicalIllness: string | null;
  currentMedicalProblems: string | null;
  previousSurgery: string | null;
  currentMedications: string | null;
  allergies: string | null;
  psychiatricHistory: string | null;
  sleepPattern: string | null;
  appetite: string | null;
  mentalHealthAssessment: string | null;
  doctorObservations: string | null;
  emergencyMedicalNotes: string | null;
  initialAssessmentDate: string | null;
  individualCounsellingSessions: string | null;
  familyCounsellingSessions: string | null;
  psychiatristConsultation: string | null;
  generalPhysicianConsultation: string | null;
  dailyProgressReport: string | null;
  behaviouralObservations: string | null;
  treatmentPlan: string | null;
  medicationRecords: string | null;
  recoveryProgress: string | null;
  dischargeDate: string | null;
  totalTreatmentDays: number | null;
  reasonForDischarge: string | null;
  counsellorFinalRemarks: string | null;
  doctorFinalRemarks: string | null;
  followUpAppointmentDate: string | null;
  aftercarePlan: string | null;
  familyHandoverDetails: string | null;
  previousTreatmentPeriods?: PreviousTreatmentPeriod[] | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export type FinanceTransactionType =
  | 'PAYMENT'
  | 'BILL'
  | 'REFUND'
  | 'EXPENSE'
  | 'ADVANCE'
  | 'ADJUSTMENT';

export type FinanceCategory =
  | 'TREATMENT_FEE'
  | 'MEDICINE'
  | 'DOCTOR_VISIT'
  | 'ROOM_BOARD'
  | 'DIAGNOSTICS'
  | 'ADMISSION_ADVANCE'
  | 'OTHER';

export type FinancePaymentMethod =
  | 'CASH'
  | 'UPI'
  | 'BANK_TRANSFER'
  | 'CARD'
  | 'CHEQUE'
  | 'N_A';

export type FinanceTransactionStatus =
  | 'PENDING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'REFUNDED';

export interface PatientEpisodeRangeView {
  id: string;
  episodeSequence: number;
  admissionDate: string;
  dischargeDate: string | null;
  admissionStatus: string;
  isCurrentActive: boolean;
}

export interface FinanceTransactionView {
  id: string;
  patientName: string;
  patientId?: string;
  episodeId?: string | null;
  episodeSequence?: number | null;
  episodeAdmissionDate?: string | null;
  episodeDischargeDate?: string | null;
  transactionType: FinanceTransactionType;
  category: FinanceCategory;
  currency: 'INR';
  transactionAmountInr: number;
  transactionDate: string;
  transactionReason: string;
  paymentMethod: FinancePaymentMethod | null;
  referenceNo: string | null;
  status: FinanceTransactionStatus;
  isSettled: boolean;
  settledAt: string | null;
  cancelledOrRefundedAt: string | null;
  statusNote: string | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PatientFinanceSummaryView {
  currency: 'INR';
  totalTransactions: number;
  completedBilledInr: number;
  completedPaidInr: number;
  completedAdjustmentsInr: number;
  completedExpensesInr: number;
  pendingPaymentsInr: number;
  advanceInr: number;
  balanceDueInr: number;
  pendingCount: number;
  pendingTotalInr: number;
  cancelledCount: number;
  cancelledTotalInr: number;
  refundedCount: number;
  refundedTotalInr: number;
}

export interface PatientFinanceDashboardResponse {
  patient: {
    patientName: string;
    patientId: string;
    admissionDate: string;
    dischargeDate?: string | null;
    admissionStatus: string;
    assignedRoomBedNo: string | null;
    guardianEmail?: string | null;
    guardianEmailVerified?: boolean;
    statementEmailExcluded?: boolean;
    isArchived?: boolean;
  };
  todayIst?: string;
  episodes?: PatientEpisodeRangeView[];
  summary: PatientFinanceSummaryView;
  transactions: FinanceTransactionView[];
}

export type StatementPeriodPreset =
  | 'previous_month'
  | 'current_month'
  | 'custom'
  | 'overall'
  | 'discharge_final';

export type StatementArtifactStatus =
  | 'PENDING'
  | 'GENERATING'
  | 'UPLOADING'
  | 'READY'
  | 'FAILED'
  | 'PURGED';

export type StatementBatchStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'PARTIAL_FAILURE'
  | 'FAILED'
  | 'CANCELLED';

export type EmailCampaignStatus =
  | 'DRAFT'
  | 'PENDING'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'PARTIAL_FAILURE'
  | 'FAILED'
  | 'CANCELLED';

export type EmailDeliveryStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'ACCEPTED'
  | 'SENT'
  | 'DELIVERED'
  | 'BOUNCED'
  | 'FAILED'
  | 'CANCELLED';

export interface GithubDispatchFeedback {
  configured: boolean;
  dispatched: boolean;
  workflowFile: string;
  targetEnvironment: string;
  message: string;
}

export interface PatientStatementVersionSummary {
  id: string;
  versionNumber: number;
  artifactStatus: StatementArtifactStatus;
  regenerationReason: string | null;
  triggerSource: 'CRON' | 'MANUAL' | 'DISCHARGE';
  totalChargesInr: string;
  totalPaymentsInr: string;
  closingBalanceInr: string;
  outstandingAmountInr: string;
  generatedAt: string | null;
  createdAt: string;
}

export interface PatientStatementListItemView {
  id: string;
  statementNumber: string;
  patientName: string;
  patientId: string;
  episodeId?: string | null;
  episodeSequence?: number | null;
  episodeAdmissionDate?: string | null;
  episodeDischargeDate?: string | null;
  admissionStatus: string;
  guardianEmail?: string | null;
  guardianEmailVerified?: boolean;
  statementEmailExcluded?: boolean;
  periodType: 'MONTHLY' | 'CUSTOM' | 'OVERALL' | 'DISCHARGE_FINAL';
  billingYearMonth: string | null;
  periodStart: string;
  periodEnd: string;
  isFinalSettlement: boolean;
  currentVersion: number;
  latestReadyVersionId: string | null;
  hasReadyPdf: boolean;
  createdAt: string;
  versions: PatientStatementVersionSummary[];
}

export interface InvoiceBatchSummaryView {
  id: string;
  batchType: string;
  billingYearMonth: string | null;
  periodStart: string;
  periodEnd: string;
  triggerSource: 'CRON' | 'MANUAL' | 'DISCHARGE';
  status: StatementBatchStatus;
  totalPatients: number;
  completedCount: number;
  failedCount: number;
  createdAt: string;
  completedAt: string | null;
  patientName?: string | null;
  patientId?: string | null;
  statementNumber?: string | null;
  periodType?: string | null;
}

export interface InvoiceBatchDetailView extends InvoiceBatchSummaryView {
  jobs: Array<{
    id: string;
    jobType: string;
    statementId: string;
    statementVersionId: string;
    statementNumber: string;
    patientName: string;
    isFinalSettlement: boolean;
    versionNumber: number;
    artifactStatus: StatementArtifactStatus;
    status: string;
    attemptCount: number;
    maxAttempts: number;
    lastError: string | null;
    workerId?: string | null;
    lockedAt?: string | null;
    lockExpiresAt?: string | null;
    nextRunAt: string;
    completedAt: string | null;
  }>;
}

export interface EmailCampaignSummaryView {
  id: string;
  batchId: string | null;
  batchType?: string | null;
  billingYearMonth: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  triggerSource: 'CRON' | 'MANUAL' | 'DISCHARGE';
  status: EmailCampaignStatus;
  totalRecipients: number;
  verifiedRecipients: number;
  excludedRecipients: number;
  pendingCount: number;
  acceptedCount: number;
  deliveredCount: number;
  failedCount: number;
  bouncedCount: number;
  hasProviderAccepted?: boolean;
  createdAt: string;
  completedAt: string | null;
  patientName?: string | null;
  patientId?: string | null;
  statementNumber?: string | null;
  periodType?: string | null;
}

export interface BatchRecipientPreviewItem {
  statementId: string;
  statementNumber: string;
  patientId: string;
  patientName: string;
  guardianEmail: string | null;
  eligible: boolean;
  exclusionCode?: string;
  exclusionReason?: string;
}

export interface BatchRecipientPreviewResponse {
  batchId: string;
  billingYearMonth: string | null;
  totalRecipients: number;
  verifiedRecipients: number;
  excludedRecipients: number;
  items: BatchRecipientPreviewItem[];
}

export interface EmailDeliveryLogItemView {
  id: string;
  campaignId: string;
  statementId: string;
  statementVersionId: string;
  versionNumber?: number | null;
  artifactStatus?: string | null;
  latestReadyVersionId?: string | null;
  isSuperseded?: boolean;
  statementNumber: string;
  billingYearMonth: string | null;
  patientName: string;
  recipientNameSnapshot: string;
  recipientEmailSnapshot: string;
  isResend: boolean;
  resendSequence: number;
  resendReason: string | null;
  queueStatus: string;
  deliveryStatus: EmailDeliveryStatus;
  provider: string;
  providerMessageId: string | null;
  attemptCount: number;
  triggerSource: 'CRON' | 'MANUAL' | 'DISCHARGE';
  lastAttemptedAt: string | null;
  acceptedAt: string | null;
  deliveredAt: string | null;
  failureReason: string | null;
  createdAt: string;
}

export interface StatementDownloadUrlResponse {
  statementId: string;
  statementNumber: string;
  versionNumber: number;
  filename: string;
  sha256Checksum: string | null;
  url: string;
  expiresInSeconds: number;
}

export interface AdHocPreviewItem {
  episodeId: string | null;
  episodeSequence: number | null;
  episodeLabel: string | null;
  statementNumber: string;
  periodLabel: string;
  html: string;
}

export interface AdHocPreviewResponse {
  statementNumber: string;
  periodLabel: string;
  html: string;
  previews?: AdHocPreviewItem[];
}

export interface StoredStatementPreviewResponse {
  statementId: string;
  statementNumber: string;
  versionNumber: number;
  artifactStatus: StatementArtifactStatus;
  html: string;
}

export interface EmailQuotaStatusView {
  provider: string;
  dailyLimit: number;
  usedToday: number;
  remainingToday: number;
  utcDate: string;
  resetsAtUtcIso: string;
}

export interface PatientAdmissionStatsView {
  current: number;
  admitted: number;
  active: number;
  followUp: number;
  discharged: number;
  dischargedActive?: number;
  dischargedArchived?: number;
  total: number;
}

export interface PatientFinanceOverviewRow {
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
}

export interface PatientFinanceOverviewResponse {
  summary: {
    activeCount: number;
    activeDueCount: number;
    activeDueTotalInr: number;
    activeAdvanceCount: number;
    activeAdvanceTotalInr: number;
    activeSettledCount: number;
    dischargedOutstandingCount: number;
    dischargedOutstandingTotalInr: number;
    dischargedAdvanceCount?: number;
    dischargedAdvanceTotalInr?: number;
    totalOutstandingCount?: number;
    totalOutstandingInr?: number;
    totalPatientsCount: number;
  };
  activePatients: PatientFinanceOverviewRow[];
  dischargedOutstandingPatients: PatientFinanceOverviewRow[];
  dischargedAdvancePatients?: PatientFinanceOverviewRow[];
  outstandingPatients?: PatientFinanceOverviewRow[];
}

export interface SuperAdminFinanceEmailResponse {
  sent: boolean;
  duesOnly?: boolean;
  recipients: string[];
  provider: 'resend' | 'smtp';
  messageIds: string[];
  totalPatientsReported: number;
}

export interface AdmissionArchiveListItemView {
  id: string;
  episodeId?: string | null;
  episodeSequence?: number | null;
  patientId: string;
  patientName: string;
  guardianName: string | null;
  guardianPhoneNumber: string | null;
  admissionDate: string;
  dischargeDate: string;
  archiveStatus:
    | 'PENDING'
    | 'ARCHIVING'
    | 'ARCHIVED'
    | 'FAILED'
    | 'RESTORE_PENDING'
    | 'RESTORED';
  archiveFormatVersion: string;
  archivedAt: string | null;
  restoredAt: string | null;
  updatedAt: string;
  errorMessage?: string | null;
  b2CleanupPending?: boolean;
  b2CleanupFailed?: boolean;
}

export type ArchiveOperationType =
  | 'ARCHIVE'
  | 'EXACT_RESTORE'
  | 'READMISSION_RESTORE'
  | 'B2_CLEANUP'
  | 'RECONCILE';

export type ArchiveOperationStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'ARCHIVED'
  | 'RESTORE_PENDING'
  | 'RESTORED'
  | 'CLEANUP_PENDING'
  | 'COMPLETED'
  | 'FAILED';

export interface ArchiveOperationListItemView {
  id: string;
  archiveId: string | null;
  episodeId: string | null;
  episodeSequence: number | null;
  patientId: string;
  patientName: string;
  operationType: ArchiveOperationType;
  status: ArchiveOperationStatus;
  stage: string;
  initiatedById: string | null;
  initiatedByEmail: string | null;
  initiatedAt: string;
  lastAttemptAt: string | null;
  nextRetryAt: string | null;
  retryCount: number;
  maxAttempts: number;
  b2UploadStatus: string | null;
  b2DeleteStatus: string | null;
  dbStatus: string | null;
  readmissionDate: string | null;
  failureReason: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ArchiveOperationDetailView
  extends ArchiveOperationListItemView {
  orphanedB2Keys: string[];
  metadataJson: Record<string, unknown> | null;
}

export interface FinanceRestoreSummaryView {
  archivesFound: number;
  archivedTransactionsCount: number;
  liveTransactionsBeforeCount: number;
  insertedCount: number;
  skippedDuplicateCount: number;
  totalTransactionsAfterCount: number;
  balanceDueInr: number;
  advanceInr: number;
  completedPaidInr: number;
  refundedTotalInr: number;
  sourceKeys: string[];
  statementsCount?: number;
  emailDeliveriesCount?: number;
  historicalPdfsAvailable?: false;
}

export interface ActiveArchiveOperationView {
  type:
    | 'ARCHIVE'
    | 'RESTORE'
    | 'SNAPSHOT_REBUILD'
    | 'B2_CLEANUP'
    | 'RECONCILE'
    | 'FINANCE_PURGE'
    | 'PATIENT_PURGE'
    | 'UNKNOWN';
  startedAt: string;
  elapsedSeconds: number;
  stage: string;
  operationRef: string | null;
}

export interface ArchiveLockStatusResponse {
  locked: boolean;
  retryAfterSeconds: number;
  activeOperation: ActiveArchiveOperationView | null;
}

export interface AdmissionArchiveDetailResponse {
  archive: AdmissionArchiveListItemView;
  readOnly: true;
  source:
    | 'B2_ENCRYPTED_SIDECAR'
    | 'RESTORED_ACTIVE_TABLE'
    | 'RESTORED_EPISODE_SNAPSHOT';
  archivedAtIso?: string;
  episode?: {
    id: string;
    episodeSequence: number;
    admissionDate: string;
    dischargeDate: string;
  } | null;
  financeSummary?: PatientFinanceSummaryView;
  liveTransactionsCount?: number;
  hasFinanceArchive?: boolean;
  patient: Record<string, unknown>;
}

export interface ArchivedFinanceLedgerResponse {
  archive: AdmissionArchiveListItemView;
  readOnly: true;
  exportedAtIso: string;
  previousExportedAtIso: string | null;
  mergedFromExistingArchive: boolean;
  financeSummary: PatientFinanceSummaryView;
  transactions: Array<Record<string, unknown>>;
  statementsCount: number;
  emailDeliveriesCount: number;
}

export interface AdmissionArchiveRestoreResponse {
  restored: boolean;
  alreadyRestored: boolean;
  mode?: 'readmission' | 'exact';
  patientName: string;
  patientId: string;
  admissionDate?: string;
  admissionStatus?: string;
  previousTreatmentPeriodsCount?: number;
  b2Deleted?: boolean;
  b2CleanupPending?: boolean;
  b2CleanupWarning?: string;
  financeRestoreSummary?: FinanceRestoreSummaryView;
}

export interface AdmissionEpisodeView {
  id: string;
  patientAccountId: string;
  patientId: string;
  patientName: string;
  admissionDate: string;
  dischargeDate: string | null;
  admissionStatus: string;
  episodeSequence: number;
  isCurrentActive: boolean;
  isHistorical: boolean;
  source: string;
  totalTreatmentDays: number | null;
  reasonForDischarge: string | null;
  assignedCounsellor: string | null;
  assignedRoomBedNo: string | null;
  admissionType: string | null;
  mainAddiction: string | null;
  reasonForAdmission: string | null;
  counsellorFinalRemarks: string | null;
  doctorFinalRemarks: string | null;
  followUpAppointmentDate: string | null;
  aftercarePlan: string | null;
  familyHandoverDetails: string | null;
  medicationRecords: string | null;
  clinicalSnapshotJson: Record<string, unknown> | null;
  hasArchiveRecord: boolean;
  archiveId: string | null;
  archiveStatus: string | null;
  isPatientArchived: boolean;
  totalPatientEpisodes: number;
  linkedTransactionsCount?: number;
  linkedTransactionsTotalInr?: number;
  linkedStatementsCount?: number;
  overlappingStatementsCount?: number;
  patientBalanceDueInr?: number;
  patientAdvanceInr?: number;
  createdAt: string;
  updatedAt: string;
}

export interface PatientEpisodesResponse {
  patient: {
    patientAccountId: string;
    patientId: string;
    patientName: string;
    admissionStatus: string;
    admissionDate: string;
    dischargeDate: string | null;
    isArchived: boolean;
    totalEpisodes: number;
    historicalEpisodesCount: number;
  };
  episodes: AdmissionEpisodeView[];
}

export interface EpisodeSyncSummaryResponse {
  patientsScanned: number;
  activePatientsScanned: number;
  archivesScanned: number;
  archivesFailed: number;
  episodesCreated: number;
  episodesUpdated: number;
  patientsResequenced: number;
  warnings: string[];
}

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
