import * as React from 'react';
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import {
  Archive,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Download,
  Edit3,
  FileText,
  History,
  ImagePlus,
  IndianRupee,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { ArchiveOperationBusyModal } from '@/components/admissions/ArchiveOperationBusyModal';
import {
  PermanentDeletePatientModal,
  formatPermanentDeleteSummary,
} from '@/components/admissions/PermanentDeletePatientModal';
import { PatientEpisodesPanel } from '@/components/admissions/PatientEpisodesPanel';
import { PatientNameAutocomplete } from '@/components/admissions/PatientNameAutocomplete';
import { ExpensiveActionConfirmModal } from '@/components/finance/ExpensiveActionConfirmModal';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/context/auth-context';
import {
  ApiClientError,
  archivePatientAdmission,
  createAdminAdmission,
  deleteAdmissionPatientPhoto,
  exportAdmissionDocument,
  fetchAdminAdmissionByName,
  fetchAdminAdmissionStats,
  fetchAdminAdmissions,
  fetchPatientFinanceDashboard,
  triggerDischargeSettlement,
  updateAdminAdmission,
  updateAdmissionGuardianPreferences,
  uploadAdmissionPatientPhoto,
  verifyAdmissionGuardianEmail,
} from '@/lib/api-client';
import { formatIstDate, getTodayIstDateInput } from '@/lib/ist-date';
import { cn } from '@/lib/utils';
import type {
  ActiveArchiveOperationView,
  PatientAdmissionDetailView,
  PatientAdmissionListItemView,
  PatientAdmissionStatsView,
  PatientFinanceSummaryView,
} from '@/types/step42b';
import {
  ADMISSION_SECTIONS,
  type AdmissionEditableKey,
  type AdmissionFormValues,
  admissionDetailToFormValues,
  applyAdmissionAutoCalculations,
  calculateTotalTreatmentDays,
  createEmptyAdmissionForm,
  formValuesToApiPayload,
} from './AdmissionFieldConfig';

interface PreviousTreatmentPeriodDraft {
  admissionDate: string;
  dischargeDate: string;
  totalTreatmentDays: string;
  reasonForDischarge: string;
  isExisting?: boolean;
}

const TEXTAREA_CLASSES =
  'w-full rounded-md border border-[#D8E3E1] bg-white px-3 py-2 text-sm text-[#1A2423] placeholder:text-[#7A8C89] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15 disabled:cursor-not-allowed disabled:bg-[#F1F5F4]';

const SELECT_CLASSES =
  'h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const MAX_PATIENT_PHOTO_BYTES = 5 * 1024 * 1024;
const ALLOWED_PATIENT_PHOTO_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

function statusPillVariant(status: string | null) {
  const normalized = (status ?? '').trim().toLowerCase();
  if (!normalized || normalized === 'active' || normalized === 'admitted') {
    return 'brand' as const;
  }
  if (normalized === 'completed' || normalized === 'discharged') {
    return 'success' as const;
  }
  return 'warning' as const;
}

export function AdmissionsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams<{ patientName?: string }>();

  const isCreateRoute = location.pathname.endsWith('/admissions/new');
  const selectedRouteName =
    !isCreateRoute &&
    params.patientName &&
    params.patientName !== 'search'
      ? params.patientName
      : null;

  const { hasPermission } = useAuth();
  const canWrite = hasPermission('admission:write');
  const canExport = hasPermission('admission:export');
  const canViewFinance = hasPermission('finance:read');
  const canVerifyGuardian = hasPermission('admission:guardian:verify');
  const canGenerateStatements = hasPermission('finance:statements:generate');
  const canArchiveRead = hasPermission('admission:archive:read');
  const canDeletePatient = hasPermission('admission:delete');

  // Search / filter state matching search mock
  const [autocompleteValue, setAutocompleteValue] = React.useState(
    selectedRouteName ?? '',
  );
  const [appliedSearch, setAppliedSearch] = React.useState('');
  const [fromDate, setFromDate] = React.useState('');
  const [toDate, setToDate] = React.useState('');
  const [items, setItems] = React.useState<PatientAdmissionListItemView[]>([]);
  const [meta, setMeta] = React.useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 0,
  });
  const [page, setPage] = React.useState(1);
  const [hasSearched, setHasSearched] = React.useState(false);
  const [loadingList, setLoadingList] = React.useState(false);
  const [previewListItem, setPreviewListItem] =
    React.useState<PatientAdmissionListItemView | null>(null);

  // Selected dossier detail
  const [selectedRecord, setSelectedRecord] =
    React.useState<PatientAdmissionDetailView | null>(null);
  const [loadingDetail, setLoadingDetail] = React.useState(false);
  const [stats, setStats] = React.useState<PatientAdmissionStatsView | null>(
    null,
  );
  const [linkedFinanceSummary, setLinkedFinanceSummary] =
    React.useState<PatientFinanceSummaryView | null>(null);

  // Create / Edit 6-section intake form
  const [editingFromDossier, setEditingFromDossier] = React.useState(false);
  const [formValues, setFormValues] = React.useState<AdmissionFormValues>(
    createEmptyAdmissionForm,
  );
  const [previousTreatmentPeriods, setPreviousTreatmentPeriods] =
    React.useState<PreviousTreatmentPeriodDraft[]>([]);
  const [photoFile, setPhotoFile] = React.useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = React.useState<string | null>(
    null,
  );
  const [removeExistingPhoto, setRemoveExistingPhoto] = React.useState(false);
  const photoInputRef = React.useRef<HTMLInputElement | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [exportingFormat, setExportingFormat] = React.useState<
    'txt' | 'docx' | null
  >(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [guardianPanelMode, setGuardianPanelMode] = React.useState<
    'verify' | 'exclude' | 'discharge' | null
  >(null);
  const [guardianActionInput, setGuardianActionInput] = React.useState('');
  const [dischargeDateInput, setDischargeDateInput] = React.useState('');
  const [guardianBusy, setGuardianBusy] = React.useState(false);
  const [confirmDischargeOpen, setConfirmDischargeOpen] = React.useState(false);
  const [confirmSaveDischargedOpen, setConfirmSaveDischargedOpen] =
    React.useState(false);
  const [confirmArchiveOpen, setConfirmArchiveOpen] = React.useState(false);
  const [confirmDeletePatientOpen, setConfirmDeletePatientOpen] =
    React.useState(false);
  const [archiveBusyState, setArchiveBusyState] = React.useState<{
    open: boolean;
    retryAfterSeconds: number;
    activeOperation: ActiveArchiveOperationView | null;
    retryAction: 'save' | 'archive' | null;
  }>({
    open: false,
    retryAfterSeconds: 30,
    activeOperation: null,
    retryAction: null,
  });
  const preserveNoticeOnNextRouteRef = React.useRef(false);

  const isFormView = isCreateRoute || editingFromDossier;

  const loadList = React.useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await fetchAdminAdmissions({
        page,
        limit: 20,
        search: appliedSearch,
        fromDate,
        toDate,
      });
      setItems(res.data.items);
      setMeta(res.data.meta);
      setPreviewListItem((prev) =>
        prev
          ? res.data.items.find((i) => i.patientName === prev.patientName) ??
            res.data.items[0] ??
            null
          : res.data.items[0] ?? null,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to load admission records.',
      );
    } finally {
      setLoadingList(false);
    }
  }, [page, appliedSearch, fromDate, toDate]);

  const loadStats = React.useCallback(async () => {
    try {
      const next = await fetchAdminAdmissionStats();
      setStats(next);
    } catch {
      // Summary count strip degrades silently if stats fetch fails
    }
  }, []);

  const loadDetail = React.useCallback(
    async (patientName: string) => {
      setLoadingDetail(true);
      setError(null);
      try {
        const [detail, financeRes] = await Promise.all([
          fetchAdminAdmissionByName(patientName),
          canViewFinance
            ? fetchPatientFinanceDashboard(patientName).catch(() => null)
            : Promise.resolve(null),
        ]);
        setSelectedRecord(detail);
        setLinkedFinanceSummary(financeRes?.summary ?? null);
        setAutocompleteValue(detail.patientName);
        setEditingFromDossier(false);
      } catch (err) {
        setSelectedRecord(null);
        setLinkedFinanceSummary(null);
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load patient admission record.',
        );
      } finally {
        setLoadingDetail(false);
      }
    },
    [canViewFinance],
  );

  const clearSearchResults = React.useCallback(() => {
    setHasSearched(false);
    setAppliedSearch('');
    setItems([]);
    setPreviewListItem(null);
    setMeta({ page: 1, limit: 20, total: 0, totalPages: 0 });
    setLoadingList(false);
  }, []);

  React.useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 10000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  React.useEffect(() => {
    if (preserveNoticeOnNextRouteRef.current) {
      preserveNoticeOnNextRouteRef.current = false;
      return;
    }
    setNotice(null);
    setError(null);
  }, [location.pathname]);

  React.useEffect(() => {
    if (!photoFile) {
      setPhotoPreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(photoFile);
    setPhotoPreviewUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [photoFile]);

  const clearPendingPhotoSelection = React.useCallback(() => {
    setPhotoFile(null);
    setRemoveExistingPhoto(false);
    if (photoInputRef.current) {
      photoInputRef.current.value = '';
    }
  }, []);

  React.useEffect(() => {
    if (!isFormView && !selectedRouteName) {
      void loadStats();
    }
  }, [isFormView, selectedRouteName, loadStats]);

  React.useEffect(() => {
    if (!isFormView && !selectedRouteName && hasSearched) {
      void loadList();
    }
  }, [isFormView, selectedRouteName, hasSearched, loadList]);

  React.useEffect(() => {
    if (isCreateRoute) {
      setSelectedRecord(null);
      setEditingFromDossier(false);
      setFormValues(createEmptyAdmissionForm());
      setPreviousTreatmentPeriods([]);
      clearPendingPhotoSelection();
      setError(null);
      return;
    }
    if (selectedRouteName) {
      clearPendingPhotoSelection();
      void loadDetail(selectedRouteName);
    } else {
      setSelectedRecord(null);
      setEditingFromDossier(false);
      clearPendingPhotoSelection();
      setAutocompleteValue('');
      setFromDate('');
      setToDate('');
      clearSearchResults();
    }
  }, [
    isCreateRoute,
    selectedRouteName,
    loadDetail,
    clearSearchResults,
    clearPendingPhotoSelection,
  ]);

  function handleSearchQueryChange(nextVal: string) {
    setNotice(null);
    setError(null);
    setAutocompleteValue(nextVal);
    if (nextVal.trim() === '') {
      setAppliedSearch('');
      setPage(1);
      if (!fromDate && !toDate) {
        clearSearchResults();
      }
    }
  }

  function handleSearchDatabase(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    setPage(1);
    setAppliedSearch(autocompleteValue.trim());
    setHasSearched(true);
  }

  function handleResetFilters() {
    setNotice(null);
    setError(null);
    setAutocompleteValue('');
    setFromDate('');
    setToDate('');
    setPage(1);
    clearSearchResults();
  }

  function openEditForm() {
    if (!selectedRecord) return;
    setError(null);
    setNotice(null);
    setFormValues(admissionDetailToFormValues(selectedRecord));
    setPreviousTreatmentPeriods(
      (selectedRecord.previousTreatmentPeriods ?? []).map((p) => ({
        admissionDate: p.admissionDate ?? '',
        dischargeDate: p.dischargeDate ?? '',
        totalTreatmentDays:
          p.totalTreatmentDays === null || p.totalTreatmentDays === undefined
            ? ''
            : String(p.totalTreatmentDays),
        reasonForDischarge: p.reasonForDischarge ?? '',
        isExisting: true,
      })),
    );
    clearPendingPhotoSelection();
    setEditingFromDossier(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function updateFormField(key: AdmissionEditableKey, value: string) {
    setFormValues((prev) =>
      applyAdmissionAutoCalculations(
        {
          ...prev,
          [key]: value,
        },
        key,
      ),
    );
  }

  function handleSelectPatientPhoto(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(null);
    if (!ALLOWED_PATIENT_PHOTO_TYPES.has(file.type)) {
      setError(
        'Patient photograph must be a JPEG, PNG, or WebP image file.',
      );
      event.target.value = '';
      return;
    }
    if (file.size > MAX_PATIENT_PHOTO_BYTES) {
      setError('Patient photograph must be 5 MB or smaller.');
      event.target.value = '';
      return;
    }
    setRemoveExistingPhoto(false);
    setPhotoFile(file);
  }

  async function handleSaveForm(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite) return;

    if (formValues.patientName.trim().length < 2) {
      setError('Patient Full Name must be at least 2 characters.');
      return;
    }
    if (!formValues.admissionDate.trim()) {
      setError('Admission Date is required.');
      return;
    }
    if (!formValues.admissionStatus.trim()) {
      setError('Admission Status is required.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const isMarkingDischarged =
      formValues.admissionStatus.trim().toLowerCase() === 'discharged';
    if (isMarkingDischarged && !formValues.dischargeDate.trim()) {
      setError(
        'Discharge Date is required when Admission Status is marked Discharged.',
      );
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (
      formValues.dischargeDate.trim() &&
      formValues.dischargeDate.trim() < formValues.admissionDate.trim()
    ) {
      setError('Discharge Date cannot be earlier than Admission Date.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (
      editingFromDossier &&
      selectedRecord &&
      isMarkingDischarged &&
      linkedFinanceSummary &&
      linkedFinanceSummary.balanceDueInr > 0
    ) {
      setError(
        `Patient "${selectedRecord.patientName}" has pending outstanding dues of ₹${linkedFinanceSummary.balanceDueInr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} and cannot be marked Discharged. Clear pending dues first (advance credit is permitted).`,
      );
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const emailCandidate = formValues.guardianEmail.trim();
    if (
      emailCandidate.length > 0 &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailCandidate)
    ) {
      setError('Provide a valid Guardian Email Address.');
      return;
    }

    for (let idx = 0; idx < previousTreatmentPeriods.length; idx += 1) {
      const entry = previousTreatmentPeriods[idx];
      const adm = entry.admissionDate.trim();
      const dis = entry.dischargeDate.trim();
      if (!adm && !dis) continue;
      if (!adm || !dis) {
        setError(
          `Previous Treatment Period #${idx + 1} must include both Admission Date and Discharge Date (or remove the row).`,
        );
        return;
      }
      if (dis < adm) {
        setError(
          `Previous Treatment Period #${idx + 1}: Discharge Date cannot be earlier than Admission Date.`,
        );
        return;
      }
    }

    const transitioningToDischarged =
      isMarkingDischarged &&
      (!selectedRecord ||
        selectedRecord.admissionStatus.trim().toLowerCase() !== 'discharged');
    if (transitioningToDischarged && !confirmSaveDischargedOpen) {
      setConfirmSaveDischargedOpen(true);
      return;
    }

    await executeFormSave();
  }

  async function executeFormSave() {
    setConfirmSaveDischargedOpen(false);
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const cleanedPreviousPeriods = previousTreatmentPeriods
        .map((p) => {
          const daysRaw = p.totalTreatmentDays.trim();
          const parsedDays =
            daysRaw === '' ? null : Math.trunc(Number(daysRaw));
          const reasonRaw = p.reasonForDischarge.trim();
          return {
            admissionDate: p.admissionDate.trim(),
            dischargeDate: p.dischargeDate.trim(),
            totalTreatmentDays:
              parsedDays !== null && Number.isFinite(parsedDays)
                ? parsedDays
                : null,
            reasonForDischarge: reasonRaw.length > 0 ? reasonRaw : null,
          };
        })
        .filter((p) => p.admissionDate.length > 0 && p.dischargeDate.length > 0);

      if (isCreateRoute) {
        let savedRecord = await createAdminAdmission({
          ...formValuesToApiPayload(formValues, 'create'),
          previousTreatmentPeriods: cleanedPreviousPeriods,
        });
        let photoWarning: string | null = null;
        if (photoFile) {
          try {
            savedRecord = await uploadAdmissionPatientPhoto(
              savedRecord.patientName,
              photoFile,
            );
          } catch (photoErr) {
            photoWarning =
              photoErr instanceof ApiClientError
                ? photoErr.message
                : 'Admission saved, but patient photograph upload failed.';
          }
        }
        clearPendingPhotoSelection();
        preserveNoticeOnNextRouteRef.current = true;
        if (photoWarning) {
          setNotice(
            `Saved admission record for "${savedRecord.patientName}" (Patient ID: ${savedRecord.patientId}), but photo upload failed: ${photoWarning}. Use Edit Dossier to retry.`,
          );
        } else {
          setNotice(
            `Saved admission record for "${savedRecord.patientName}" (Patient ID: ${savedRecord.patientId}).`,
          );
        }
        navigate(`/admissions/${encodeURIComponent(savedRecord.patientName)}`);
      } else if (editingFromDossier && selectedRecord) {
        let updated = await updateAdminAdmission(selectedRecord.patientName, {
          ...formValuesToApiPayload(formValues, 'update'),
          previousTreatmentPeriods: cleanedPreviousPeriods,
        });
        let photoWarning: string | null = null;
        if (photoFile) {
          try {
            updated = await uploadAdmissionPatientPhoto(
              updated.patientName,
              photoFile,
            );
          } catch (photoErr) {
            photoWarning =
              photoErr instanceof ApiClientError
                ? photoErr.message
                : 'Patient photograph upload failed.';
          }
        } else if (removeExistingPhoto && updated.patientPhotoUrl) {
          try {
            updated = await deleteAdmissionPatientPhoto(updated.patientName);
          } catch (photoErr) {
            photoWarning =
              photoErr instanceof ApiClientError
                ? photoErr.message
                : 'Patient photograph removal failed.';
          }
        }
        clearPendingPhotoSelection();
        setSelectedRecord(updated);
        setEditingFromDossier(false);
        setNotice(
          photoWarning
            ? `Updated admission details for "${updated.patientName}", but photo update failed: ${photoWarning}. Use Edit Dossier to retry.`
            : `Updated admission details for "${updated.patientName}".`,
        );
        void loadStats();
        if (updated.patientName !== selectedRecord.patientName) {
          preserveNoticeOnNextRouteRef.current = true;
          navigate(`/admissions/${encodeURIComponent(updated.patientName)}`, {
            replace: true,
          });
        }
      }
    } catch (err) {
      if (
        err instanceof ApiClientError &&
        err.status === 409 &&
        err.code === 'ARCHIVE_OPERATION_BUSY'
      ) {
        setArchiveBusyState({
          open: true,
          retryAfterSeconds: err.retryAfterSeconds ?? 30,
          activeOperation: err.activeOperation ?? null,
          retryAction: 'save',
        });
        return;
      }
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to save admission record.',
      );
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  }

  async function handleExport(
    patientName: string,
    format: 'txt' | 'docx',
    patientId?: string,
  ) {
    if (!canExport) return;
    setExportingFormat(format);
    setError(null);
    setNotice(null);
    try {
      await exportAdmissionDocument(patientName, format, patientId);
      setNotice(`Exported "${patientName}" admission record as .${format}.`);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : `Failed to export .${format} document.`,
      );
    } finally {
      setExportingFormat(null);
    }
  }

  const sectionCompletion = React.useMemo(() => {
    return ADMISSION_SECTIONS.map((sec) => {
      const filled = sec.fields.filter(
        (f) => (formValues[f.key] ?? '').trim().length > 0,
      ).length;
      const requiredFields = sec.fields.filter((f) => f.requiredOnCreate);
      const requiredFilled = requiredFields.filter(
        (f) => (formValues[f.key] ?? '').trim().length > 0,
      ).length;
      const requiredTotal = requiredFields.length;
      const missingRequired = requiredTotal > 0 && requiredFilled < requiredTotal;
      const isChecked =
        requiredTotal > 0 ? requiredFilled === requiredTotal : filled > 0;
      return {
        id: sec.id,
        number: sec.number,
        title: sec.title,
        filled,
        total: sec.fields.length,
        isChecked,
        missingRequired,
      };
    });
  }, [formValues]);

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <nav
        aria-label="Breadcrumb"
        className="flex flex-wrap items-center gap-1.5 text-xs text-[#4A5D5B]"
      >
        <Link to="/dashboard" className="hover:text-[#1E5F5B] hover:underline">
          Admin Portal
        </Link>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        <Link to="/admissions" className="hover:text-[#1E5F5B] hover:underline">
          Admissions
        </Link>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="font-semibold text-[#1A2423]">
          {isCreateRoute
            ? 'New Patient Admission'
            : editingFromDossier
              ? `Edit: ${selectedRecord?.patientName ?? ''}`
              : selectedRecord
                ? selectedRecord.patientName
                : 'Search Patient Records'}
        </span>
      </nav>

      {/* Top Page Header */}
      <div className="flex flex-col gap-3 rounded-lg border border-[#D8E3E1] bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#191C1C]">
            {isFormView
              ? 'Patient Admission & Clinical Intake'
              : selectedRecord
                ? 'Patient Admission Dossier'
                : 'Patient Admission Search & Records'}
          </h1>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            {isFormView
              ? 'Confidential resident registration across 6 intake sections (keyed by PATIENT_NAME) restricted to SUPER_ADMIN & ADMIN.'
              : selectedRecord
                ? 'Complete 6-section intake profile with Simple Text (.txt) and Word (.docx) document export.'
                : 'Query the clinical intake database by Patient Name (prefilled DB suggestions), admission type, status, or date range.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isFormView ? (
            <React.Fragment key="adm-form-actions">
              <Button
                key="adm-btn-cancel"
                type="button"
                variant="outline"
                onClick={() => {
                  if (isCreateRoute) {
                    navigate('/admissions');
                  } else {
                    setEditingFromDossier(false);
                  }
                }}
              >
                <X className="h-4 w-4" />
                <span>Cancel</span>
              </Button>
              {canWrite ? (
                <Button
                  key="adm-btn-save"
                  type="submit"
                  form="admission-intake-form"
                  disabled={saving}
                >
                  <Save className="h-4 w-4" />
                  <span>
                    {saving
                      ? 'Saving...'
                      : isCreateRoute
                        ? 'Submit Admission'
                        : 'Save Changes'}
                  </span>
                </Button>
              ) : null}
            </React.Fragment>
          ) : selectedRecord ? (
            <React.Fragment key="adm-dossier-actions">
              <Button
                key="adm-btn-all"
                type="button"
                variant="outline"
                onClick={() => navigate('/admissions')}
              >
                <ChevronLeft className="h-4 w-4" />
                <span>All Records</span>
              </Button>
              {canWrite ? (
                <Button key="adm-btn-edit" type="button" onClick={openEditForm}>
                  <Edit3 className="h-4 w-4" />
                  <span>Edit Dossier</span>
                </Button>
              ) : null}
            </React.Fragment>
          ) : (
            <React.Fragment key="adm-list-actions">
              <Link
                to="/admissions/episodes"
                className="inline-flex h-10 items-center gap-1.5 rounded-md border border-[#D8E3E1] bg-white px-3.5 text-sm font-medium text-[#1A2423] hover:bg-[#F8FAF9]"
              >
                <History className="h-4 w-4 text-[#1E5F5B]" />
                <span>Episodes</span>
              </Link>
              {canArchiveRead ? (
                <Link
                  to="/admissions/archives"
                  className="inline-flex h-10 items-center gap-1.5 rounded-md border border-[#D8E3E1] bg-white px-3.5 text-sm font-medium text-[#1A2423] hover:bg-[#F8FAF9]"
                >
                  <Archive className="h-4 w-4 text-[#1E5F5B]" />
                  <span>Admission Archive</span>
                </Link>
              ) : null}
              {canWrite ? (
                <Button
                  key="adm-btn-new"
                  type="button"
                  onClick={() => navigate('/admissions/new')}
                >
                  <UserPlus className="h-4 w-4" />
                  <span>+ New Admission</span>
                </Button>
              ) : null}
            </React.Fragment>
          )}
        </div>
      </div>

      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      {selectedRecord?.needsDateReview ? (
        <Alert variant="warning">
          <span>
            <strong>NEEDS_REVIEW:</strong>{' '}
            {selectedRecord.dateReviewNote ||
              'Legacy admission/discharge dates require clinical verification. Open Edit Dossier to confirm valid dates.'}
          </span>
        </Alert>
      ) : null}

      {/* ================================================================= */}
      {/* VIEW 1: 2-COLUMN 6-SECTION INTAKE / EDIT FORM (/admissions/new)   */}
      {/* ================================================================= */}
      {isFormView ? (
        <form
          id="admission-intake-form"
          onSubmit={(e) => void handleSaveForm(e)}
          className="grid grid-cols-1 gap-6 lg:grid-cols-12"
        >
          <div className="space-y-5 lg:col-span-8">
            {ADMISSION_SECTIONS.map((section) => (
              <Card key={section.id} id={`adm-sec-${section.number}`}>
                <CardHeader className="flex flex-row items-start justify-between gap-3 border-b border-[#F1F5F4] pb-3.5">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-base text-[#191C1C]">
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-[#EEF4F3] font-mono text-xs font-bold text-[#1E5F5B] tabular-nums">
                        {section.number}
                      </span>
                      <span>{section.title}</span>
                    </CardTitle>
                    <p className="mt-1 text-xs text-[#4A5D5B]">
                      {section.description}
                    </p>
                  </div>
                  <Badge variant="neutral" className="shrink-0">
                    {section.badge}
                  </Badge>
                </CardHeader>
                <CardContent className="grid items-start gap-4 pt-5 sm:grid-cols-2 xl:grid-cols-3">
                  {section.id === 'admission' &&
                  editingFromDossier &&
                  formValues.admissionStatus.trim().toLowerCase() ===
                    'discharged' &&
                  linkedFinanceSummary &&
                  linkedFinanceSummary.balanceDueInr > 0 ? (
                    <div className="sm:col-span-2 xl:col-span-3">
                      <Alert variant="destructive">
                        This patient has pending outstanding dues of ₹
                        {linkedFinanceSummary.balanceDueInr.toLocaleString(
                          'en-IN',
                          {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          },
                        )}{' '}
                        and cannot be marked Discharged until pending dues are
                        settled (advance credit is permitted).
                      </Alert>
                    </div>
                  ) : null}
                  {section.id === 'personal' ? (
                    <div className="sm:col-span-2 xl:col-span-3 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-4">
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-center gap-3.5">
                          <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#D8E3E1] bg-white">
                            {photoPreviewUrl ? (
                              <img
                                src={photoPreviewUrl}
                                alt="Selected patient portrait preview"
                                className="h-full w-full object-cover"
                              />
                            ) : !removeExistingPhoto &&
                              editingFromDossier &&
                              selectedRecord?.patientPhotoUrl ? (
                              <img
                                src={selectedRecord.patientPhotoUrl}
                                alt={selectedRecord.patientName}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <ImagePlus
                                className="h-6 w-6 text-[#7A8C89]"
                                aria-hidden="true"
                              />
                            )}
                          </div>
                          <div>
                            <Label htmlFor="adm-patient-photo">
                              Patient Photograph (optional)
                            </Label>
                            <p className="mt-0.5 text-xs text-[#4A5D5B]">
                              JPEG, PNG, or WebP (max 5 MB). Automatically resized,
                              EXIF-stripped, and WebP-compressed in S3 object storage
                              without adding to the public Media Library.
                            </p>
                            {photoFile ? (
                              <p className="mt-1 text-xs font-medium text-[#1E5F5B]">
                                Selected: {photoFile.name} (
                                {Math.max(1, Math.round(photoFile.size / 1024))} KB)
                              </p>
                            ) : removeExistingPhoto ? (
                              <p className="mt-1 text-xs font-medium text-[#BA1A1A]">
                                Existing photograph will be removed on save.
                              </p>
                            ) : null}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            ref={photoInputRef}
                            id="adm-patient-photo"
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            onChange={handleSelectPatientPhoto}
                            className="sr-only"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => photoInputRef.current?.click()}
                          >
                            <ImagePlus className="h-3.5 w-3.5" />
                            <span>
                              {photoFile ||
                              (!removeExistingPhoto &&
                                editingFromDossier &&
                                selectedRecord?.patientPhotoUrl)
                                ? 'Change Photo'
                                : 'Upload Photo'}
                            </span>
                          </Button>
                          {photoFile ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => clearPendingPhotoSelection()}
                            >
                              <X className="h-3.5 w-3.5" />
                              <span>Clear</span>
                            </Button>
                          ) : editingFromDossier &&
                            selectedRecord?.patientPhotoUrl &&
                            !removeExistingPhoto ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setRemoveExistingPhoto(true)}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-[#BA1A1A]" />
                              <span>Remove</span>
                            </Button>
                          ) : removeExistingPhoto ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setRemoveExistingPhoto(false)}
                            >
                              <span>Keep Existing</span>
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  ) : null}
                  {section.fields.map((field) => {
                    const val = formValues[field.key] ?? '';
                    return (
                      <div
                        key={field.key}
                        className={cn(
                          'space-y-1.5',
                          field.fullWidth && 'sm:col-span-2 xl:col-span-3',
                        )}
                      >
                        <Label
                          htmlFor={`adm-${field.key}`}
                          className={cn(
                            !field.fullWidth &&
                              'leading-tight sm:flex sm:min-h-[2.25rem] sm:items-end',
                          )}
                        >
                          <span>
                            {field.label}
                            {field.requiredOnCreate ? (
                              <span className="text-[#BA1A1A]"> *</span>
                            ) : null}
                          </span>
                        </Label>
                        {field.inputType === 'textarea' ? (
                          <textarea
                            id={`adm-${field.key}`}
                            rows={3}
                            value={val}
                            placeholder={field.placeholder}
                            onChange={(e) =>
                              updateFormField(field.key, e.target.value)
                            }
                            className={TEXTAREA_CLASSES}
                          />
                        ) : field.inputType === 'select' ? (
                          <select
                            id={`adm-${field.key}`}
                            value={val}
                            required={field.requiredOnCreate}
                            className={SELECT_CLASSES}
                            onChange={(e) =>
                              updateFormField(field.key, e.target.value)
                            }
                          >
                            <option value="">
                              {field.emptyOptionLabel ?? `Select ${field.label}`}
                            </option>
                            {(field.options ?? []).map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                            {val && !(field.options ?? []).includes(val) ? (
                              <option value={val}>{val}</option>
                            ) : null}
                          </select>
                        ) : (
                          <Input
                            id={`adm-${field.key}`}
                            type={field.inputType}
                            value={val}
                            required={field.requiredOnCreate}
                            disabled={
                              editingFromDossier && field.key === 'patientId'
                            }
                            placeholder={field.placeholder}
                            className="tabular-nums"
                            onChange={(e) =>
                              updateFormField(field.key, e.target.value)
                            }
                          />
                        )}
                        {editingFromDossier && field.key === 'patientId' ? (
                          <p className="text-[11px] font-medium text-[#4A5D5B]">
                            Permanent once assigned — Patient ID cannot be changed or reused.
                          </p>
                        ) : field.helperText ? (
                          <p className="text-[11px] text-[#4A5D5B]">
                            {field.helperText}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                  {section.id === 'discharge' ? (
                    <div className="sm:col-span-2 xl:col-span-3 space-y-3 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <Label>Previous Treatment Periods</Label>
                          <p className="mt-0.5 text-xs text-[#4A5D5B]">
                            Prior admission &amp; discharge date pairs. To edit dates or delete an existing historical episode (and confirm removal of its linked financial transactions), use the <strong>Admission Episodes &amp; Prior History</strong> panel on the dossier.
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setPreviousTreatmentPeriods((prev) => [
                              ...prev,
                              {
                                admissionDate: '',
                                dischargeDate: '',
                                totalTreatmentDays: '',
                                reasonForDischarge: '',
                              },
                            ])
                          }
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Add Previous Period</span>
                        </Button>
                      </div>
                      {previousTreatmentPeriods.length === 0 ? (
                        <p className="text-xs italic text-[#7A8C89]">
                          No previous treatment periods recorded.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {previousTreatmentPeriods.map((period, idx) => (
                            <div
                              key={idx}
                              className="space-y-3 rounded-md border border-[#D8E3E1] bg-white p-3"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono text-xs font-semibold text-[#1E5F5B] tabular-nums">
                                  Previous Period #{idx + 1}
                                  {period.isExisting ? ' (Saved Episode)' : ''}
                                </span>
                                {period.isExisting ? (
                                  <span className="text-[11px] text-[#6B7E7C]">
                                    Manage via Admission Episodes
                                  </span>
                                ) : (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    aria-label={`Remove previous treatment period ${idx + 1}`}
                                    onClick={() =>
                                      setPreviousTreatmentPeriods((prev) =>
                                        prev.filter((_, rowIdx) => rowIdx !== idx),
                                      )
                                    }
                                  >
                                    <Trash2 className="h-4 w-4 text-[#BA1A1A]" />
                                  </Button>
                                )}
                              </div>
                              <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 xl:grid-cols-3">
                                <div className="space-y-1">
                                  <Label htmlFor={`adm-prev-adm-${idx}`}>
                                    Previous Admission Date
                                  </Label>
                                  <Input
                                    id={`adm-prev-adm-${idx}`}
                                    type="date"
                                    disabled={Boolean(period.isExisting)}
                                    className="tabular-nums"
                                    value={period.admissionDate}
                                    onChange={(e) => {
                                      const nextAdm = e.target.value;
                                      setPreviousTreatmentPeriods((prev) =>
                                        prev.map((row, rowIdx) => {
                                          if (rowIdx !== idx) return row;
                                          const autoDays = row.dischargeDate
                                            ? calculateTotalTreatmentDays(
                                                nextAdm,
                                                row.dischargeDate,
                                              )
                                            : null;
                                          return {
                                            ...row,
                                            admissionDate: nextAdm,
                                            totalTreatmentDays: row.dischargeDate
                                              ? autoDays === null
                                                ? ''
                                                : String(autoDays)
                                              : row.totalTreatmentDays,
                                          };
                                        }),
                                      );
                                    }}
                                  />
                                </div>
                                <div className="space-y-1">
                                  <Label htmlFor={`adm-prev-dis-${idx}`}>
                                    Previous Discharge Date
                                  </Label>
                                  <Input
                                    id={`adm-prev-dis-${idx}`}
                                    type="date"
                                    disabled={Boolean(period.isExisting)}
                                    className="tabular-nums"
                                    value={period.dischargeDate}
                                    onChange={(e) => {
                                      const nextDis = e.target.value;
                                      setPreviousTreatmentPeriods((prev) =>
                                        prev.map((row, rowIdx) => {
                                          if (rowIdx !== idx) return row;
                                          const autoDays =
                                            calculateTotalTreatmentDays(
                                              row.admissionDate,
                                              nextDis,
                                            );
                                          return {
                                            ...row,
                                            dischargeDate: nextDis,
                                            totalTreatmentDays:
                                              autoDays === null
                                                ? ''
                                                : String(autoDays),
                                          };
                                        }),
                                      );
                                    }}
                                  />
                                </div>
                                <div className="space-y-1">
                                  <Label htmlFor={`adm-prev-days-${idx}`}>
                                    Total Treatment Days
                                  </Label>
                                  <Input
                                    id={`adm-prev-days-${idx}`}
                                    type="number"
                                    className="tabular-nums"
                                    placeholder="Auto"
                                    value={period.totalTreatmentDays}
                                    onChange={(e) => {
                                      const nextVal = e.target.value;
                                      setPreviousTreatmentPeriods((prev) =>
                                        prev.map((row, rowIdx) =>
                                          rowIdx === idx
                                            ? {
                                                ...row,
                                                totalTreatmentDays: nextVal,
                                              }
                                            : row,
                                        ),
                                      );
                                    }}
                                  />
                                </div>
                              </div>
                              <div className="space-y-1">
                                <Label htmlFor={`adm-prev-reason-${idx}`}>
                                  Reason for Discharge
                                </Label>
                                <Input
                                  id={`adm-prev-reason-${idx}`}
                                  type="text"
                                  placeholder="Optional reason for previous discharge"
                                  value={period.reasonForDischarge}
                                  onChange={(e) => {
                                    const nextVal = e.target.value;
                                    setPreviousTreatmentPeriods((prev) =>
                                      prev.map((row, rowIdx) =>
                                        rowIdx === idx
                                          ? {
                                              ...row,
                                              reasonForDischarge: nextVal,
                                            }
                                          : row,
                                      ),
                                    );
                                  }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Sticky Right Sidebar Rail */}
          <aside className="space-y-5 lg:col-span-4">
            <div className="space-y-5 lg:sticky lg:top-6">
              <Card className="border-[#B9E9E4] bg-[#EEF4F3]/75">
                <CardContent className="space-y-2 p-5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#1E5F5B]">
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    <span>Clinical Privacy Notice</span>
                  </div>
                  <p className="text-xs leading-relaxed text-[#3F4947]">
                    All patient intake records are persisted under{' '}
                    <code>patient_admissions</code> keyed by{' '}
                    <strong>PATIENT_NAME</strong>, audit-logged with redacted PII,
                    and strictly restricted to <code>SUPER_ADMIN</code> &amp;{' '}
                    <code>ADMIN</code> roles.
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="border-b border-[#F1F5F4] pb-3">
                  <CardTitle className="text-base">Admission Summary</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 pt-4">
                  <ul className="space-y-2.5 text-xs">
                    {sectionCompletion.map((sec, idx) => {
                      return (
                        <li
                          key={sec.id}
                          className="flex items-center justify-between gap-2"
                        >
                          <a
                            href={`#adm-sec-${sec.number}`}
                            onClick={(e) => {
                              e.preventDefault();
                              document
                                .getElementById(`adm-sec-${sec.number}`)
                                ?.scrollIntoView({ behavior: 'smooth' });
                            }}
                            className="flex min-w-0 items-center gap-2 font-medium text-[#1A2423] hover:text-[#1E5F5B]"
                          >
                            {sec.isChecked ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#1E5F5B]" />
                            ) : (
                              <Circle className="h-3.5 w-3.5 shrink-0 text-[#7A8C89]" />
                            )}
                            <span className="tabular-nums">
                              {sec.number}.{' '}
                              {sec.title.replace(' Information', '').replace(' History', '')}
                            </span>
                          </a>
                          <Badge
                            variant={
                              sec.isChecked
                                ? idx === 0
                                  ? 'brand'
                                  : 'success'
                                : sec.missingRequired && sec.filled > 0
                                  ? 'warning'
                                  : 'neutral'
                            }
                            className="shrink-0 tabular-nums"
                          >
                            {sec.filled}/{sec.total}
                          </Badge>
                        </li>
                      );
                    })}
                  </ul>

                  <div className="border-t border-[#F1F5F4] pt-3">
                    <Button
                      type="submit"
                      className="w-full"
                      disabled={saving}
                    >
                      <Save className="h-4 w-4" />
                      <span>
                        {saving
                          ? 'Saving...'
                          : isCreateRoute
                            ? 'Complete & Register Patient'
                            : 'Save Updated Dossier'}
                      </span>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </div>
          </aside>
        </form>
      ) : loadingDetail ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-[#4A5D5B]">
            Loading patient admission dossier...
          </CardContent>
        </Card>
      ) : selectedRecord ? (
        /* =============================================================== */
        /* VIEW 2: FULL 6-SECTION DOSSIER (/admissions/:patientName)       */
        /* =============================================================== */
        <div className="space-y-5">
          <Card className="border-[#B9E9E4] bg-white">
            <CardContent className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-start gap-4">
                {selectedRecord.patientPhotoUrl ? (
                  <img
                    src={selectedRecord.patientPhotoUrl}
                    alt={selectedRecord.patientName}
                    className="h-16 w-16 shrink-0 rounded-lg border border-[#D8E3E1] object-cover bg-[#F8FAF9]"
                  />
                ) : null}
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-bold text-[#1A2423]">
                      {selectedRecord.patientName}
                    </h2>
                    <Badge variant="brand" className="font-mono tabular-nums">
                      {selectedRecord.patientId}
                    </Badge>
                    <Badge variant={statusPillVariant(selectedRecord.admissionStatus)}>
                      {selectedRecord.admissionStatus || 'Admitted'}
                    </Badge>
                    {selectedRecord.guardianEmailVerified ? (
                      <Badge variant="success">Guardian Email Verified</Badge>
                    ) : selectedRecord.guardianEmail ? (
                      <Badge variant="warning">Guardian Email Unverified</Badge>
                    ) : null}
                    {selectedRecord.statementEmailExcluded ? (
                      <Badge variant="danger">Emails Excluded</Badge>
                    ) : null}
                  </div>
                  <p className="text-xs text-[#4A5D5B] tabular-nums">
                    Admitted {formatIstDate(selectedRecord.admissionDate)}
                    {selectedRecord.assignedRoomBedNo
                      ? ` · Room/Bed: ${selectedRecord.assignedRoomBedNo}`
                      : ''}
                    {selectedRecord.assignedCounsellor
                      ? ` · Counsellor: ${selectedRecord.assignedCounsellor}`
                      : ''}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canViewFinance ? (
                  <Link
                    to={`/admissions/${encodeURIComponent(selectedRecord.patientName)}/finance`}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#1E5F5B] bg-[#EEF4F3] px-3 text-xs font-semibold text-[#1E5F5B] hover:bg-[#DCE9E7]"
                  >
                    <IndianRupee className="h-3.5 w-3.5" />
                    <span>Open Patient Finance</span>
                  </Link>
                ) : null}
                {canExport ? (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={exportingFormat !== null}
                      onClick={() =>
                        void handleExport(
                          selectedRecord.patientName,
                          'txt',
                          selectedRecord.patientId,
                        )
                      }
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>
                        {exportingFormat === 'txt'
                          ? 'Exporting...'
                          : 'Export Text (.txt)'}
                      </span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={exportingFormat !== null}
                      onClick={() =>
                        void handleExport(
                          selectedRecord.patientName,
                          'docx',
                          selectedRecord.patientId,
                        )
                      }
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>
                        {exportingFormat === 'docx'
                          ? 'Exporting...'
                          : 'Export Word (.docx)'}
                      </span>
                    </Button>
                  </>
                ) : null}
                {canVerifyGuardian ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setGuardianActionInput('');
                        setGuardianPanelMode((m) =>
                          m === 'verify' ? null : 'verify',
                        );
                      }}
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>
                        {selectedRecord.guardianEmailVerified
                          ? 'Guardian Verified'
                          : 'Verify Guardian Email'}
                      </span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setGuardianActionInput('');
                        setGuardianPanelMode((m) =>
                          m === 'exclude' ? null : 'exclude',
                        );
                      }}
                    >
                      <span>
                        {selectedRecord.statementEmailExcluded
                          ? 'Re-enable Statement Emails'
                          : 'Exclude Emails'}
                      </span>
                    </Button>
                  </>
                ) : null}
                {canGenerateStatements &&
                selectedRecord.admissionStatus.trim().toLowerCase() ===
                  'discharged' &&
                Boolean(selectedRecord.dischargeDate) ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setDischargeDateInput(
                        selectedRecord.dischargeDate ??
                          getTodayIstDateInput(),
                      );
                      setGuardianPanelMode((m) =>
                        m === 'discharge' ? null : 'discharge',
                      );
                    }}
                  >
                    <span>Final Discharge Settlement</span>
                  </Button>
                ) : null}
                {canWrite &&
                selectedRecord.admissionStatus.trim().toLowerCase() ===
                  'discharged' ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={guardianBusy}
                    onClick={() => setConfirmArchiveOpen(true)}
                  >
                    <Archive className="h-3.5 w-3.5 text-[#1E5F5B]" />
                    <span>Archive Dossier to B2</span>
                  </Button>
                ) : null}
                {canDeletePatient ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={guardianBusy}
                    onClick={() => setConfirmDeletePatientOpen(true)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete Patient Record</span>
                  </Button>
                ) : null}
              </div>
            </CardContent>

            {guardianPanelMode === 'verify' ? (
              <div className="border-t border-[#D8E3E1] bg-[#F8FAF9] px-5 py-4">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="min-w-[240px] flex-1 space-y-1">
                    <Label htmlFor="guardian-verify-note">
                      Guardian Verification / Revocation Audit Note (
                      {selectedRecord.guardianEmail || 'No email set'})
                    </Label>
                    <Input
                      id="guardian-verify-note"
                      placeholder="e.g. Confirmed guardian inbox over telephone verification"
                      value={guardianActionInput}
                      onChange={(e) => setGuardianActionInput(e.target.value)}
                    />
                  </div>
                  <Button
                    type="button"
                    disabled={guardianBusy || guardianActionInput.trim().length < 3}
                    onClick={() => {
                      void (async () => {
                        setGuardianBusy(true);
                        setError(null);
                        try {
                          const updated = await verifyAdmissionGuardianEmail(
                            selectedRecord.patientName,
                            {
                              verified: !selectedRecord.guardianEmailVerified,
                              note: guardianActionInput.trim(),
                            },
                          );
                          setSelectedRecord(updated);
                          setGuardianPanelMode(null);
                          setNotice(
                            updated.guardianEmailVerified
                              ? 'Guardian email verified for statement delivery.'
                              : 'Guardian email verification revoked.',
                          );
                        } catch (err) {
                          setError(
                            err instanceof ApiClientError
                              ? err.message
                              : 'Failed to update guardian verification.',
                          );
                        } finally {
                          setGuardianBusy(false);
                        }
                      })();
                    }}
                  >
                    {selectedRecord.guardianEmailVerified
                      ? 'Revoke Verification'
                      : 'Confirm Verified'}
                  </Button>
                </div>
              </div>
            ) : null}

            {guardianPanelMode === 'exclude' ? (
              <div className="border-t border-[#D8E3E1] bg-[#F8FAF9] px-5 py-4">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="min-w-[240px] flex-1 space-y-1">
                    <Label htmlFor="guardian-exclude-reason">
                      {selectedRecord.statementEmailExcluded
                        ? 'Re-include Guardian in Automated Statement Delivery'
                        : 'Exclusion Reason (Cancels Any Pending Queued Emails)'}
                    </Label>
                    <Input
                      id="guardian-exclude-reason"
                      placeholder="e.g. Guardian receives printed copy directly at reception"
                      value={guardianActionInput}
                      onChange={(e) => setGuardianActionInput(e.target.value)}
                    />
                  </div>
                  <Button
                    type="button"
                    variant={
                      selectedRecord.statementEmailExcluded
                        ? 'default'
                        : 'destructive'
                    }
                    disabled={
                      guardianBusy ||
                      (!selectedRecord.statementEmailExcluded &&
                        guardianActionInput.trim().length < 3)
                    }
                    onClick={() => {
                      void (async () => {
                        setGuardianBusy(true);
                        setError(null);
                        try {
                          const updated =
                            await updateAdmissionGuardianPreferences(
                              selectedRecord.patientName,
                              {
                                statementEmailExcluded:
                                  !selectedRecord.statementEmailExcluded,
                                reason: guardianActionInput.trim() || undefined,
                              },
                            );
                          setSelectedRecord(updated);
                          setGuardianPanelMode(null);
                          setNotice(
                            updated.statementEmailExcluded
                              ? 'Guardian excluded from statement email delivery.'
                              : 'Guardian re-enabled for statement email delivery.',
                          );
                        } catch (err) {
                          setError(
                            err instanceof ApiClientError
                              ? err.message
                              : 'Failed to update email delivery preference.',
                          );
                        } finally {
                          setGuardianBusy(false);
                        }
                      })();
                    }}
                  >
                    {selectedRecord.statementEmailExcluded
                      ? 'Re-enable Delivery'
                      : 'Confirm Exclude'}
                  </Button>
                </div>
              </div>
            ) : null}

            {guardianPanelMode === 'discharge' ? (
              <div className="space-y-3 border-t border-[#D8E3E1] bg-[#F8FAF9] px-5 py-4">
                {selectedRecord.admissionStatus !== 'Discharged' &&
                linkedFinanceSummary &&
                linkedFinanceSummary.balanceDueInr > 0 ? (
                  <Alert variant="destructive">
                    Patient &ldquo;{selectedRecord.patientName}&rdquo; has
                    pending outstanding dues of ₹
                    {linkedFinanceSummary.balanceDueInr.toLocaleString(
                      'en-IN',
                      { minimumFractionDigits: 2, maximumFractionDigits: 2 },
                    )}{' '}
                    and cannot be marked Discharged. Clear pending dues in
                    Patient Finance first (advance credit is permitted).
                  </Alert>
                ) : null}
                <div className="flex flex-wrap items-end gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="discharge-cutoff-date">
                      Discharge Cut-off Date (Queues Final Settlement PDF for Discharged Patient)
                    </Label>
                    <Input
                      id="discharge-cutoff-date"
                      type="date"
                      value={dischargeDateInput}
                      onChange={(e) => setDischargeDateInput(e.target.value)}
                    />
                  </div>
                  <Button
                    type="button"
                    disabled={
                      guardianBusy ||
                      !dischargeDateInput ||
                      selectedRecord.admissionStatus.trim().toLowerCase() !==
                        'discharged' ||
                      !selectedRecord.dischargeDate
                    }
                    onClick={() => setConfirmDischargeOpen(true)}
                  >
                    Generate Final Settlement PDF
                  </Button>
                </div>
              </div>
            ) : null}
          </Card>

          <div className="space-y-5">
            <PatientEpisodesPanel
              patientId={selectedRecord.patientId}
              patientName={selectedRecord.patientName}
              canWrite={canWrite}
              refreshToken={selectedRecord.updatedAt}
              onEpisodesChanged={() => {
                void loadDetail(selectedRecord.patientName);
              }}
            />
            {ADMISSION_SECTIONS.map((section) => (
              <Card key={section.id}>
                <CardHeader className="flex flex-row items-center justify-between border-b border-[#F1F5F4] pb-3">
                  <CardTitle className="flex items-center gap-2 text-base text-[#1E5F5B]">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-[#EEF4F3] font-mono text-xs font-bold tabular-nums">
                      {section.number}
                    </span>
                    <span>{section.title}</span>
                  </CardTitle>
                  <Badge variant="neutral">{section.badge}</Badge>
                </CardHeader>
                <CardContent className="grid gap-4 pt-4 sm:grid-cols-2 lg:grid-cols-3">
                  {section.fields.map((field) => {
                    const raw = selectedRecord[field.key];
                    const display =
                      raw === null ||
                      raw === undefined ||
                      String(raw).trim() === ''
                        ? '—'
                        : field.inputType === 'date'
                          ? formatIstDate(String(raw))
                          : String(raw);
                    return (
                      <div
                        key={field.key}
                        className={cn(
                          'rounded-md border border-[#F1F5F4] bg-[#F8FAF9] p-3',
                          field.fullWidth && 'sm:col-span-2 lg:col-span-3',
                        )}
                      >
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-[#4A5D5B]">
                          {field.label}
                        </p>
                        <p className="mt-1 whitespace-pre-line break-words text-sm text-[#1A2423] tabular-nums">
                          {display}
                        </p>
                      </div>
                    );
                  })}
                  {section.id === 'discharge' ? (
                    <div className="rounded-md border border-[#F1F5F4] bg-[#F8FAF9] p-3 sm:col-span-2 lg:col-span-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[#4A5D5B]">
                        Previous Treatment Periods
                      </p>
                      {selectedRecord.previousTreatmentPeriods &&
                      selectedRecord.previousTreatmentPeriods.length > 0 ? (
                        <ul className="mt-1.5 space-y-1 text-sm text-[#1A2423] tabular-nums">
                          {selectedRecord.previousTreatmentPeriods.map(
                            (period, idx) => (
                              <li
                                key={`${period.admissionDate}-${period.dischargeDate}-${idx}`}
                                className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5"
                              >
                                <span className="font-mono text-xs font-semibold text-[#1E5F5B]">
                                  #{idx + 1}
                                </span>
                                <span className="font-medium">
                                  {formatIstDate(period.admissionDate)} →{' '}
                                  {formatIstDate(period.dischargeDate)}
                                </span>
                                {period.totalTreatmentDays !== null &&
                                period.totalTreatmentDays !== undefined ? (
                                  <span className="text-xs text-[#4A5D5B]">
                                    ({period.totalTreatmentDays} days)
                                  </span>
                                ) : null}
                                {period.reasonForDischarge ? (
                                  <span className="text-xs text-[#4A5D5B]">
                                    · Reason: {period.reasonForDischarge}
                                  </span>
                                ) : null}
                              </li>
                            ),
                          )}
                        </ul>
                      ) : (
                        <p className="mt-1 text-sm text-[#1A2423]">—</p>
                      )}
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      ) : (
        /* =============================================================== */
        /* VIEW 3: SEARCH & RECORDS DASHBOARD (/admissions)                */
        /* =============================================================== */
        <div className="space-y-5">
          {/* Patient Census Count Summary */}
          <div className="grid gap-4 sm:grid-cols-3">
            <Card className="border-[#D8E3E1]">
              <CardContent className="p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-[#4A5D5B]">
                  Current Patients (Admitted + Active + Follow-Up)
                </p>
                <p className="mt-1.5 text-2xl font-bold text-[#1E5F5B] tabular-nums">
                  {stats ? stats.current : '—'}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#4A5D5B] tabular-nums">
                  <span>
                    Admitted:{' '}
                    <strong className="text-[#1A2423]">
                      {stats ? stats.admitted : '—'}
                    </strong>
                  </span>
                  <span>
                    Active:{' '}
                    <strong className="text-[#1A2423]">
                      {stats ? stats.active : '—'}
                    </strong>
                  </span>
                  <span>
                    Follow-Up:{' '}
                    <strong className="text-[#1A2423]">
                      {stats ? stats.followUp : '—'}
                    </strong>
                  </span>
                </div>
              </CardContent>
            </Card>
            <Card className="border-[#D8E3E1]">
              <CardContent className="p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-[#4A5D5B]">
                  Discharged Patients
                </p>
                <p className="mt-1.5 text-2xl font-bold text-[#191C1C] tabular-nums">
                  {stats ? stats.discharged : '—'}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#4A5D5B] tabular-nums">
                  <span>
                    In Active DB:{' '}
                    <strong className="text-[#1A2423]">
                      {stats ? (stats.dischargedActive ?? stats.discharged) : '—'}
                    </strong>
                  </span>
                  <span>
                    Archived:{' '}
                    {stats &&
                    canArchiveRead &&
                    (stats.dischargedArchived ?? 0) > 0 ? (
                      <Link
                        to="/admissions/archives"
                        className="font-semibold text-[#1E5F5B] hover:underline"
                      >
                        {stats.dischargedArchived}
                      </Link>
                    ) : (
                      <strong className="text-[#1A2423]">
                        {stats ? (stats.dischargedArchived ?? 0) : '—'}
                      </strong>
                    )}
                  </span>
                </div>
              </CardContent>
            </Card>
            <Card className="border-[#D8E3E1] bg-[#EEF4F3]/40">
              <CardContent className="p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-[#1E5F5B]">
                  Total Patients (Current + Discharged)
                </p>
                <p className="mt-1.5 text-2xl font-bold text-[#1E5F5B] tabular-nums">
                  {stats ? stats.total : '—'}
                </p>
                <p className="mt-2 text-xs text-[#4A5D5B]">
                  Includes active records &amp; archived discharged dossiers
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Multi-Column Search Card */}
          <Card>
            <CardContent className="pt-5">
              <form onSubmit={handleSearchDatabase} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-12 lg:items-end">
                  <div className="space-y-1.5 sm:col-span-2 lg:col-span-6">
                    <Label
                      htmlFor="admission-dashboard-autocomplete"
                      className="leading-tight"
                    >
                      Patient Name (Prefilled DB Suggestions)
                    </Label>
                    <PatientNameAutocomplete
                      id="admission-dashboard-autocomplete"
                      value={autocompleteValue}
                      onChange={handleSearchQueryChange}
                      onSelect={(item) => {
                        setNotice(null);
                        navigate(
                          `/admissions/${encodeURIComponent(item.patientName)}`,
                        );
                      }}
                      placeholder="Type Patient Full Name or Patient ID..."
                    />
                  </div>

                  <div className="space-y-1.5 sm:col-span-2 lg:col-span-6">
                    <Label htmlFor="adm-filter-from" className="leading-tight">
                      Admission Date Range
                    </Label>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <Input
                        id="adm-filter-from"
                        type="date"
                        aria-label="Admission from date"
                        className="min-w-[160px]"
                        value={fromDate}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNotice(null);
                          setError(null);
                          setFromDate(val);
                          setPage(1);
                          if (val || autocompleteValue.trim() || toDate) {
                            setHasSearched(true);
                          } else {
                            clearSearchResults();
                          }
                        }}
                      />
                      <Input
                        id="adm-filter-to"
                        type="date"
                        aria-label="Admission to date"
                        className="min-w-[160px]"
                        value={toDate}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNotice(null);
                          setError(null);
                          setToDate(val);
                          setPage(1);
                          if (val || autocompleteValue.trim() || fromDate) {
                            setHasSearched(true);
                          } else {
                            clearSearchResults();
                          }
                        }}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F1F5F4] pt-3">
                  <p className="text-xs text-[#4A5D5B]">
                    Tip: Pick a suggestion from Patient Name to open their full
                    6-section dossier, or filter the registry below.
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={handleResetFilters}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Reset</span>
                    </Button>
                    <Button type="submit" size="sm">
                      <Search className="h-3.5 w-3.5" />
                      <span>Search Database</span>
                    </Button>
                  </div>
                </div>
              </form>
            </CardContent>
          </Card>

          {/* Results Table Card */}
          <Card>
            <CardHeader className="flex flex-col gap-3 border-b border-[#F1F5F4] pb-4 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle className="text-base tabular-nums">
                Showing {items.length} of {meta.total} matching records
                {appliedSearch ? ` for "${appliedSearch}"` : ''}
              </CardTitle>
              {previewListItem && canExport ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={exportingFormat !== null}
                    onClick={() =>
                      void handleExport(
                        previewListItem.patientName,
                        'txt',
                        previewListItem.patientId,
                      )
                    }
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>Export Selected .txt</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={exportingFormat !== null}
                    onClick={() =>
                      void handleExport(
                        previewListItem.patientName,
                        'docx',
                        previewListItem.patientId,
                      )
                    }
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Export Selected .docx</span>
                  </Button>
                </div>
              ) : null}
            </CardHeader>
            <CardContent className="p-0">
              {loadingList ? (
                <div className="p-8 text-center text-sm text-[#4A5D5B]">
                  Loading patient admissions...
                </div>
              ) : items.length === 0 ? (
                <div className="p-8 text-center text-sm text-[#4A5D5B]">
                  {hasSearched ? (
                    <>
                      No admission records match your query. Click{' '}
                      <strong>+ New Admission</strong> to add a patient record.
                    </>
                  ) : (
                    <>
                      Enter a Patient Name, choose filters, or click{' '}
                      <strong>Search Database</strong> to display matching
                      patient records.
                    </>
                  )}
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden overflow-x-auto md:block">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] text-xs font-semibold uppercase tracking-wider text-[#4A5D5B]">
                          <th className="px-4 py-3">Patient ID</th>
                          <th className="px-4 py-3">Patient Name &amp; Demographics</th>
                          <th className="px-4 py-3">Contact &amp; Guardian</th>
                          <th className="px-4 py-3">Program &amp; Counsellor / Room</th>
                          <th className="px-4 py-3">Admission Date</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F4]">
                        {items.map((item) => {
                          const isSelected =
                            previewListItem?.patientName === item.patientName;
                          return (
                            <tr
                              key={item.patientName}
                              onClick={() => {
                                setNotice(null);
                                setPreviewListItem(item);
                              }}
                              className={cn(
                                'cursor-pointer transition-colors',
                                isSelected
                                  ? 'bg-[#EEF4F3]/60'
                                  : 'hover:bg-[#F8FAF9]',
                              )}
                            >
                              <td className="px-4 py-3 font-mono text-xs font-semibold text-[#1E5F5B] tabular-nums">
                                {item.patientId}
                              </td>
                              <td className="px-4 py-3">
                                <span className="block font-semibold text-[#1A2423]">
                                  {item.patientName}
                                </span>
                                <span className="text-xs text-[#4A5D5B] tabular-nums">
                                  {item.age ? `${item.age} yrs` : 'Age —'}
                                  {item.gender ? `, ${item.gender}` : ''}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-xs text-[#4A5D5B] tabular-nums">
                                <span className="block font-medium text-[#1A2423]">
                                  {item.guardianName || item.fatherName || 'Guardian —'}
                                </span>
                                <span>
                                  {item.guardianPhoneNumber ||
                                    item.patientMobileNumber ||
                                    '—'}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-xs text-[#4A5D5B]">
                                <span className="block font-medium text-[#1A2423]">
                                  {item.admissionType || item.mainAddiction || 'General Intake'}
                                </span>
                                <span>
                                  {item.assignedCounsellor || 'Unassigned'}
                                  {item.assignedRoomBedNo
                                    ? ` · ${item.assignedRoomBedNo}`
                                    : ''}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-xs text-[#4A5D5B] tabular-nums">
                                {formatIstDate(item.admissionDate)}
                              </td>
                              <td className="px-4 py-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge variant={statusPillVariant(item.admissionStatus)}>
                                    {item.admissionStatus || 'Admitted'}
                                  </Badge>
                                  {item.statementEmailExcluded ? (
                                    <Badge variant="danger">Email Excluded</Badge>
                                  ) : item.guardianEmailVerified ? (
                                    <Badge variant="success">Guardian Verified</Badge>
                                  ) : (
                                    <Badge variant="warning">
                                      Guardian Email Unverified
                                    </Badge>
                                  )}
                                </div>
                              </td>
                              <td
                                className="px-4 py-3 text-right"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center gap-1.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                      navigate(
                                        `/admissions/${encodeURIComponent(item.patientName)}`,
                                      )
                                    }
                                  >
                                    Dossier
                                  </Button>
                                  {canViewFinance ? (
                                    <Link
                                      to={`/admissions/${encodeURIComponent(item.patientName)}/finance`}
                                      className="inline-flex h-8 items-center rounded-md border border-[#D8E3E1] px-2.5 text-xs font-medium text-[#1E5F5B] hover:bg-[#EEF4F3]"
                                    >
                                      Finance
                                    </Link>
                                  ) : null}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Card Stack (< 768px) */}
                  <div className="divide-y divide-[#F1F5F4] md:hidden">
                    {items.map((item) => (
                      <div
                        key={item.patientName}
                        onClick={() => setPreviewListItem(item)}
                        className={cn(
                          'space-y-2 p-4',
                          previewListItem?.patientName === item.patientName
                            ? 'bg-[#EEF4F3]/60'
                            : 'bg-white',
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-semibold text-[#1A2423]">
                              {item.patientName}
                            </p>
                            <p className="font-mono text-xs text-[#1E5F5B] tabular-nums">
                              {item.patientId}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant={statusPillVariant(item.admissionStatus)}>
                              {item.admissionStatus || 'Admitted'}
                            </Badge>
                            {!item.guardianEmailVerified ? (
                              <Badge variant="warning">
                                Guardian Email Unverified
                              </Badge>
                            ) : null}
                          </div>
                        </div>
                        <p className="text-xs text-[#4A5D5B] tabular-nums">
                          Admitted {formatIstDate(item.admissionDate)}
                          {item.guardianPhoneNumber || item.patientMobileNumber
                            ? ` · ${item.guardianPhoneNumber || item.patientMobileNumber}`
                            : ''}
                        </p>
                        <div className="flex flex-wrap gap-2 pt-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              navigate(
                                `/admissions/${encodeURIComponent(item.patientName)}`,
                              )
                            }
                          >
                            Open Full Dossier
                          </Button>
                          {canViewFinance ? (
                            <Link
                              to={`/admissions/${encodeURIComponent(item.patientName)}/finance`}
                              className="inline-flex h-8 items-center rounded-md border border-[#D8E3E1] px-2.5 text-xs font-medium text-[#1E5F5B]"
                            >
                              Finance
                            </Link>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {meta.totalPages > 1 ? (
                <div className="flex items-center justify-between border-t border-[#F1F5F4] px-4 py-3 text-xs text-[#4A5D5B] tabular-nums">
                  <span>
                    Page {meta.page} of {meta.totalPages} ({meta.total} total)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={page >= meta.totalPages}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>

          {/* Selected Patient Quick-Preview Card (matches bottom card in mock) */}
          {previewListItem ? (
            <Card>
              <CardContent className="space-y-4 p-5">
                <div className="flex flex-col gap-3 border-b border-[#F1F5F4] pb-4 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-bold text-[#1A2423]">
                        {previewListItem.patientName}
                      </h3>
                      <Badge variant="brand" className="font-mono tabular-nums">
                        {previewListItem.patientId}
                      </Badge>
                      <Badge
                        variant={statusPillVariant(previewListItem.admissionStatus)}
                      >
                        {previewListItem.admissionStatus || 'Admitted'}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs text-[#4A5D5B] tabular-nums">
                      {previewListItem.admissionType || 'Standard Admission'}
                      {previewListItem.assignedRoomBedNo
                        ? ` · ${previewListItem.assignedRoomBedNo}`
                        : ''}
                      {` · Admitted ${formatIstDate(previewListItem.admissionDate)}`}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canExport ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={exportingFormat !== null}
                        onClick={() =>
                          void handleExport(
                            previewListItem.patientName,
                            'txt',
                            previewListItem.patientId,
                          )
                        }
                      >
                        <FileText className="h-3.5 w-3.5" />
                        <span>Export .txt</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={exportingFormat !== null}
                        onClick={() =>
                          void handleExport(
                            previewListItem.patientName,
                            'docx',
                            previewListItem.patientId,
                          )
                        }
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>Export .docx</span>
                        </Button>
                      </>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      onClick={() =>
                        navigate(
                          `/admissions/${encodeURIComponent(previewListItem.patientName)}`,
                        )
                      }
                    >
                      <span>Open Full Dossier</span>
                    </Button>
                  </div>
                </div>

                <div className="grid gap-4 md:grid-cols-3">
                  <div className="rounded-lg border border-[#F1F5F4] bg-[#F8FAF9] p-4 space-y-2 text-xs">
                    <p className="font-semibold uppercase tracking-wider text-[#4A5D5B]">
                      Personal Details
                    </p>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#4A5D5B]">Age / Gender:</span>
                      <span className="font-medium text-[#1A2423] tabular-nums">
                        {previewListItem.age ?? '—'}
                        {previewListItem.gender
                          ? `, ${previewListItem.gender}`
                          : ''}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#4A5D5B]">Guardian Name:</span>
                      <span className="font-medium text-[#1A2423]">
                        {previewListItem.guardianName ||
                          previewListItem.fatherName ||
                          '—'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#4A5D5B]">Guardian Phone:</span>
                      <span className="font-medium text-[#1A2423] tabular-nums">
                        {previewListItem.guardianPhoneNumber || '—'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#4A5D5B]">Patient Mobile:</span>
                      <span className="font-medium text-[#1A2423] tabular-nums">
                        {previewListItem.patientMobileNumber || '—'}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-[#F1F5F4] bg-[#F8FAF9] p-4 space-y-2 text-xs">
                    <p className="font-semibold uppercase tracking-wider text-[#4A5D5B]">
                      Care &amp; Assignment
                    </p>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#4A5D5B]">Main Addiction:</span>
                      <span className="font-medium text-[#1A2423]">
                        {previewListItem.mainAddiction || '—'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#4A5D5B]">Counsellor:</span>
                      <span className="font-medium text-[#1A2423]">
                        {previewListItem.assignedCounsellor || '—'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#4A5D5B]">Room / Bed:</span>
                      <span className="font-medium text-[#1A2423]">
                        {previewListItem.assignedRoomBedNo || '—'}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-[#F1F5F4] bg-[#F8FAF9] p-4 space-y-2 text-xs">
                    <p className="font-semibold uppercase tracking-wider text-[#4A5D5B]">
                      Reason for Admission
                    </p>
                    <p className="leading-relaxed text-[#1A2423]">
                      {previewListItem.reasonForAdmission ||
                        'Open Full Dossier to inspect complete 6-section medical, counselling, and discharge records.'}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          ) : null}
        </div>
      )}
      <ExpensiveActionConfirmModal
        open={confirmDischargeOpen}
        actionLabel={
          selectedRecord
            ? `Queue Final Discharge Settlement PDF for ${selectedRecord.patientName}`
            : undefined
        }
        onCancel={() => setConfirmDischargeOpen(false)}
        onConfirm={() => {
          if (!selectedRecord) return;
          void (async () => {
            setGuardianBusy(true);
            setError(null);
            try {
              const res = await triggerDischargeSettlement(
                selectedRecord.patientName,
                {
                  dischargeDate: dischargeDateInput,
                  dispatchWorker: true,
                },
              );
              await loadDetail(selectedRecord.patientName);
              void loadStats();
              setGuardianPanelMode(null);
              setNotice(
                `Final settlement ${res.statementNumber} queued (Discharge ${formatIstDate(res.dischargeDate)}). ${res.dispatch?.message ?? ''}`,
              );
            } catch (err) {
              setError(
                err instanceof ApiClientError
                  ? err.message
                  : 'Failed to generate final discharge settlement.',
              );
              window.scrollTo({ top: 0, behavior: 'smooth' });
            } finally {
              setConfirmDischargeOpen(false);
              setGuardianBusy(false);
            }
          })();
        }}
      />
      <ExpensiveActionConfirmModal
        open={confirmSaveDischargedOpen}
        actionLabel={`Confirm marking "${formValues.patientName}" Discharged (validates dues, sets discharge date, and enables encrypted B2 admission archival while preserving finance ledger)`}
        onCancel={() => setConfirmSaveDischargedOpen(false)}
        onConfirm={() => void executeFormSave()}
      />
      <ExpensiveActionConfirmModal
        open={confirmArchiveOpen}
        actionLabel={
          selectedRecord
            ? `Archive "${selectedRecord.patientName}" (${selectedRecord.patientId}) to private Backblaze B2 (.sql.zst.enc + sidecar) and remove active admission row (all finance & statements remain intact)`
            : undefined
        }
        onCancel={() => setConfirmArchiveOpen(false)}
        onConfirm={() => {
          if (!selectedRecord) return;
          void (async () => {
            setGuardianBusy(true);
            setError(null);
            try {
              const archived = await archivePatientAdmission(
                selectedRecord.patientName,
                {
                  dischargeDate: selectedRecord.dischargeDate ?? undefined,
                },
              );
              setConfirmArchiveOpen(false);
              preserveNoticeOnNextRouteRef.current = true;
              setNotice(
                `Archived "${archived.patientName}" (${archived.patientId}) to encrypted private Backblaze B2 storage.`,
              );
              void loadStats();
              navigate(canArchiveRead ? '/admissions/archives' : '/admissions');
            } catch (err) {
              setConfirmArchiveOpen(false);
              if (
                err instanceof ApiClientError &&
                err.status === 409 &&
                err.code === 'ARCHIVE_OPERATION_BUSY'
              ) {
                setArchiveBusyState({
                  open: true,
                  retryAfterSeconds: err.retryAfterSeconds ?? 30,
                  activeOperation: err.activeOperation ?? null,
                  retryAction: 'archive',
                });
                return;
              }
              setError(
                err instanceof ApiClientError
                  ? err.message
                  : 'Failed to archive patient admission to B2.',
              );
              window.scrollTo({ top: 0, behavior: 'smooth' });
            } finally {
              setGuardianBusy(false);
            }
          })();
        }}
      />

      <PermanentDeletePatientModal
        open={confirmDeletePatientOpen}
        target={
          selectedRecord
            ? {
                patientId: selectedRecord.patientId,
                patientName: selectedRecord.patientName,
                statusLabel: selectedRecord.admissionStatus,
                isArchived: false,
              }
            : null
        }
        onClose={() => setConfirmDeletePatientOpen(false)}
        onDeleted={(result, target) => {
          setConfirmDeletePatientOpen(false);
          setSelectedRecord(null);
          preserveNoticeOnNextRouteRef.current = true;
          setNotice(
            formatPermanentDeleteSummary(
              result,
              target.patientName,
              target.patientId,
            ),
          );
          void loadStats();
          void loadList();
          navigate('/admissions');
        }}
      />

      <ArchiveOperationBusyModal
        open={archiveBusyState.open}
        initialRetryAfterSeconds={archiveBusyState.retryAfterSeconds}
        initialActiveOperation={archiveBusyState.activeOperation}
        onClose={() =>
          setArchiveBusyState({
            open: false,
            retryAfterSeconds: 30,
            activeOperation: null,
            retryAction: null,
          })
        }
        onRetry={() => {
          const action = archiveBusyState.retryAction;
          setArchiveBusyState({
            open: false,
            retryAfterSeconds: 30,
            activeOperation: null,
            retryAction: null,
          });
          if (action === 'save') {
            void executeFormSave();
          } else if (action === 'archive') {
            setConfirmArchiveOpen(true);
          }
        }}
      />
    </div>
  );
}
