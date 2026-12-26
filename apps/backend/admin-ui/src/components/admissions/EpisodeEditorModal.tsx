import * as React from 'react';
import { ChevronDown, ChevronUp, Save, X } from 'lucide-react';
import { ArchiveOperationBusyModal } from '@/components/admissions/ArchiveOperationBusyModal';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  ApiClientError,
  createPatientEpisode,
  updateAdmissionEpisode,
} from '@/lib/api-client';
import { formatIstDate } from '@/lib/ist-date';
import {
  ADMISSION_SECTIONS,
  calculateTotalTreatmentDays,
} from '@/pages/admissions/AdmissionFieldConfig';
import type {
  ActiveArchiveOperationView,
  AdmissionEpisodeView,
} from '@/types/step42b';

const TEXTAREA_CLASSES =
  'w-full rounded-md border border-[#D8E3E1] bg-white px-3 py-2 text-sm text-[#1A2423] placeholder:text-[#7A8C89] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15 disabled:cursor-not-allowed disabled:bg-[#F1F5F4]';

const SELECT_CLASSES =
  'h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15 disabled:cursor-not-allowed disabled:bg-[#F1F5F4]';

interface EpisodeEditorModalProps {
  open: boolean;
  mode: 'create' | 'edit' | 'view';
  patientId: string;
  patientName: string;
  episode: AdmissionEpisodeView | null;
  existingEpisodes?: AdmissionEpisodeView[];
  canWrite: boolean;
  onClose: () => void;
  onSaved: (saved: AdmissionEpisodeView, message: string) => void;
}

interface EpisodeFormState {
  admissionDate: string;
  dischargeDate: string;
  admissionStatus: string;
  totalTreatmentDays: string;
  admissionType: string;
  assignedCounsellor: string;
  assignedRoomBedNo: string;
  mainAddiction: string;
  followUpAppointmentDate: string;
  reasonForAdmission: string;
  reasonForDischarge: string;
  counsellorFinalRemarks: string;
  doctorFinalRemarks: string;
  aftercarePlan: string;
  familyHandoverDetails: string;
  medicationRecords: string;
}

function episodeToFormState(
  ep: AdmissionEpisodeView | null,
  mode: 'create' | 'edit' | 'view',
): EpisodeFormState {
  if (!ep || mode === 'create') {
    return {
      admissionDate: '',
      dischargeDate: '',
      admissionStatus: 'Discharged',
      totalTreatmentDays: '',
      admissionType: '',
      assignedCounsellor: '',
      assignedRoomBedNo: '',
      mainAddiction: '',
      followUpAppointmentDate: '',
      reasonForAdmission: '',
      reasonForDischarge: '',
      counsellorFinalRemarks: '',
      doctorFinalRemarks: '',
      aftercarePlan: '',
      familyHandoverDetails: '',
      medicationRecords: '',
    };
  }
  return {
    admissionDate: ep.admissionDate ?? '',
    dischargeDate: ep.dischargeDate ?? '',
    admissionStatus: ep.admissionStatus ?? 'Discharged',
    totalTreatmentDays:
      ep.totalTreatmentDays === null || ep.totalTreatmentDays === undefined
        ? ''
        : String(ep.totalTreatmentDays),
    admissionType: ep.admissionType ?? '',
    assignedCounsellor: ep.assignedCounsellor ?? '',
    assignedRoomBedNo: ep.assignedRoomBedNo ?? '',
    mainAddiction: ep.mainAddiction ?? '',
    followUpAppointmentDate: ep.followUpAppointmentDate ?? '',
    reasonForAdmission: ep.reasonForAdmission ?? '',
    reasonForDischarge: ep.reasonForDischarge ?? '',
    counsellorFinalRemarks: ep.counsellorFinalRemarks ?? '',
    doctorFinalRemarks: ep.doctorFinalRemarks ?? '',
    aftercarePlan: ep.aftercarePlan ?? '',
    familyHandoverDetails: ep.familyHandoverDetails ?? '',
    medicationRecords: ep.medicationRecords ?? '',
  };
}

function snapshotToStringMap(
  raw: Record<string, unknown> | null | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const [k, v] of Object.entries(raw)) {
    out[k] = v === null || v === undefined ? '' : String(v);
  }
  return out;
}

const SUMMARY_SYNC_KEYS = new Set<string>([
  'admissionDate',
  'dischargeDate',
  'admissionStatus',
  'totalTreatmentDays',
  'admissionType',
  'assignedCounsellor',
  'assignedRoomBedNo',
  'mainAddiction',
  'followUpAppointmentDate',
  'reasonForAdmission',
  'reasonForDischarge',
  'counsellorFinalRemarks',
  'doctorFinalRemarks',
  'aftercarePlan',
  'familyHandoverDetails',
  'medicationRecords',
  'patientId',
  'patientName',
]);

export function EpisodeEditorModal({
  open,
  mode,
  patientId,
  patientName,
  episode,
  existingEpisodes,
  canWrite,
  onClose,
  onSaved,
}: EpisodeEditorModalProps) {
  const isReadOnly = mode === 'view' || !canWrite;
  const [form, setForm] = React.useState<EpisodeFormState>(() =>
    episodeToFormState(episode, mode),
  );
  const [snapshotMap, setSnapshotMap] = React.useState<Record<string, string>>(
    {},
  );
  const [snapshotExpanded, setSnapshotExpanded] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busyState, setBusyState] = React.useState<{
    open: boolean;
    retryAfterSeconds: number;
    activeOperation: ActiveArchiveOperationView | null;
  }>({ open: false, retryAfterSeconds: 30, activeOperation: null });

  React.useEffect(() => {
    if (!open) return;
    setForm(episodeToFormState(episode, mode));
    setSnapshotMap(
      mode === 'create'
        ? {}
        : snapshotToStringMap(episode?.clinicalSnapshotJson),
    );
    setSnapshotExpanded(
      Boolean(
        episode?.clinicalSnapshotJson &&
          Object.keys(episode.clinicalSnapshotJson).length > 0,
      ),
    );
    setError(null);
  }, [open, episode, mode]);

  const isMustBeDischarged = React.useMemo(() => {
    if (mode === 'create') {
      return (existingEpisodes?.length ?? 0) > 0;
    }
    if (!episode) return false;
    if (episode.isHistorical) return true;
    const epAdm = episode.admissionDate ?? '';
    return Boolean(
      existingEpisodes?.some(
        (other) => other.id !== episode.id && (other.admissionDate ?? '') > epAdm,
      ),
    );
  }, [mode, episode, existingEpisodes]);

  const patientPendingDueInr = React.useMemo(() => {
    if (episode?.patientBalanceDueInr !== undefined) {
      return episode.patientBalanceDueInr;
    }
    const latest = existingEpisodes?.[existingEpisodes.length - 1];
    return latest?.patientBalanceDueInr ?? 0;
  }, [episode, existingEpisodes]);

  const isDischargeBlockedByDues =
    !isMustBeDischarged &&
    patientPendingDueInr > 0 &&
    form.admissionStatus.trim().toLowerCase() === 'discharged' &&
    (mode === 'create' ||
      episode?.admissionStatus.trim().toLowerCase() !== 'discharged');

  React.useEffect(() => {
    if (isMustBeDischarged && form.admissionStatus !== 'Discharged') {
      setForm((prev) => ({ ...prev, admissionStatus: 'Discharged' }));
    }
  }, [isMustBeDischarged, form.admissionStatus]);

  if (!open) return null;

  function updateField<K extends keyof EpisodeFormState>(
    key: K,
    value: string,
  ) {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'admissionDate' || key === 'dischargeDate') {
        const adm = key === 'admissionDate' ? value : prev.admissionDate;
        const dis = key === 'dischargeDate' ? value : prev.dischargeDate;
        if (adm && dis) {
          const autoDays = calculateTotalTreatmentDays(adm, dis);
          next.totalTreatmentDays = autoDays === null ? '' : String(autoDays);
        } else if (!dis) {
          next.totalTreatmentDays = '';
        }
      }
      return next;
    });
  }

  function updateSnapshotField(key: string, value: string) {
    setSnapshotMap((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isReadOnly) return;

    if (!form.admissionDate.trim()) {
      setError('Admission Date is required.');
      return;
    }
    if (
      form.admissionStatus === 'Discharged' &&
      !form.dischargeDate.trim()
    ) {
      setError('Discharge Date is required when Episode Status is Discharged.');
      return;
    }
    if (isDischargeBlockedByDues) {
      const formattedDue = patientPendingDueInr.toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      setError(
        `Patient "${patientName}" has pending outstanding dues of ₹${formattedDue} and cannot be marked Discharged. Please clear pending dues first (advance credit is permitted).`,
      );
      return;
    }
    if (
      form.dischargeDate.trim() &&
      form.dischargeDate.trim() < form.admissionDate.trim()
    ) {
      setError('Discharge Date cannot be earlier than Admission Date.');
      return;
    }

    if (existingEpisodes && existingEpisodes.length > 0) {
      const candStart = form.admissionDate.trim();
      const candEnd = form.dischargeDate.trim() || '9999-12-31';
      const conflict = existingEpisodes.find((ep) => {
        if (mode !== 'create' && episode && ep.id === episode.id) return false;
        const epStart = ep.admissionDate;
        const epEnd = ep.dischargeDate ?? '9999-12-31';
        return candStart <= epEnd && epStart <= candEnd;
      });
      if (conflict) {
        setError(
          `Episode dates (${formatIstDate(candStart)} → ${form.dischargeDate.trim() ? formatIstDate(form.dischargeDate.trim()) : 'Ongoing'}) overlap with Episode #${conflict.episodeSequence} (${formatIstDate(conflict.admissionDate)} → ${conflict.dischargeDate ? formatIstDate(conflict.dischargeDate) : 'Ongoing'}). Each episode must start after the previous episode ends and end before any future episode begins.`,
        );
        return;
      }
    }

    const parsedDays = form.totalTreatmentDays.trim()
      ? Math.trunc(Number(form.totalTreatmentDays.trim()))
      : null;

    // Build updated clinicalSnapshotJson preserving existing keys + user edits
    const hasExistingSnapshot = Boolean(
      episode?.clinicalSnapshotJson &&
        Object.keys(episode.clinicalSnapshotJson).length > 0,
    );
    const hasEditedSnapshotFields = Object.values(snapshotMap).some(
      (v) => v.trim().length > 0,
    );

    let clinicalSnapshotPayload: Record<string, unknown> | undefined;
    if (hasExistingSnapshot || hasEditedSnapshotFields) {
      const merged: Record<string, unknown> = {
        ...(episode?.clinicalSnapshotJson ?? {}),
      };
      for (const [k, v] of Object.entries(snapshotMap)) {
        if (SUMMARY_SYNC_KEYS.has(k)) continue;
        const trimmed = v.trim();
        merged[k] = trimmed.length === 0 ? null : trimmed;
      }
      merged.patientId = patientId;
      merged.patientName = patientName;
      merged.admissionDate = form.admissionDate.trim();
      merged.dischargeDate = form.dischargeDate.trim() || null;
      merged.admissionStatus = form.admissionStatus;
      merged.totalTreatmentDays =
        parsedDays !== null && Number.isFinite(parsedDays) ? parsedDays : null;
      merged.admissionType = form.admissionType.trim() || null;
      merged.assignedCounsellor = form.assignedCounsellor.trim() || null;
      merged.assignedRoomBedNo = form.assignedRoomBedNo.trim() || null;
      merged.mainAddiction = form.mainAddiction.trim() || null;
      merged.followUpAppointmentDate =
        form.followUpAppointmentDate.trim() || null;
      merged.reasonForAdmission = form.reasonForAdmission.trim() || null;
      merged.reasonForDischarge = form.reasonForDischarge.trim() || null;
      merged.counsellorFinalRemarks =
        form.counsellorFinalRemarks.trim() || null;
      merged.doctorFinalRemarks = form.doctorFinalRemarks.trim() || null;
      merged.aftercarePlan = form.aftercarePlan.trim() || null;
      merged.familyHandoverDetails = form.familyHandoverDetails.trim() || null;
      merged.medicationRecords = form.medicationRecords.trim() || null;
      clinicalSnapshotPayload = merged;
    }

    const payload: Record<string, unknown> = {
      admissionDate: form.admissionDate.trim(),
      dischargeDate: form.dischargeDate.trim() || null,
      admissionStatus: form.admissionStatus,
      totalTreatmentDays:
        parsedDays !== null && Number.isFinite(parsedDays) ? parsedDays : null,
      admissionType: form.admissionType.trim() || null,
      assignedCounsellor: form.assignedCounsellor.trim() || null,
      assignedRoomBedNo: form.assignedRoomBedNo.trim() || null,
      mainAddiction: form.mainAddiction.trim() || null,
      followUpAppointmentDate: form.followUpAppointmentDate.trim() || null,
      reasonForAdmission: form.reasonForAdmission.trim() || null,
      reasonForDischarge: form.reasonForDischarge.trim() || null,
      counsellorFinalRemarks: form.counsellorFinalRemarks.trim() || null,
      doctorFinalRemarks: form.doctorFinalRemarks.trim() || null,
      aftercarePlan: form.aftercarePlan.trim() || null,
      familyHandoverDetails: form.familyHandoverDetails.trim() || null,
      medicationRecords: form.medicationRecords.trim() || null,
      ...(clinicalSnapshotPayload !== undefined
        ? { clinicalSnapshotJson: clinicalSnapshotPayload }
        : {}),
    };

    await submitPayload(payload);
  }

  async function submitPayload(payload: Record<string, unknown>) {
    setSaving(true);
    setError(null);
    try {
      if (mode === 'create') {
        const created = await createPatientEpisode(patientId, payload);
        onSaved(
          created,
          `Added Episode #${created.episodeSequence} (${formatIstDate(created.admissionDate)}${created.dischargeDate ? ` → ${formatIstDate(created.dischargeDate)}` : ''}) for "${patientName}".`,
        );
      } else if (episode) {
        const updated = await updateAdmissionEpisode(episode.id, payload);
        onSaved(
          updated,
          `Updated Episode #${updated.episodeSequence} for "${patientName}".`,
        );
      }
    } catch (err) {
      if (
        err instanceof ApiClientError &&
        err.status === 409 &&
        err.code === 'ARCHIVE_OPERATION_BUSY'
      ) {
        setBusyState({
          open: true,
          retryAfterSeconds: err.retryAfterSeconds ?? 30,
          activeOperation: err.activeOperation ?? null,
        });
        return;
      }
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to save admission episode.',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="episode-editor-title"
    >
      <div className="w-full max-w-4xl rounded-xl border border-[#D8E3E1] bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#D8E3E1] bg-[#F8FAF9] px-5 py-4 rounded-t-xl">
          <div className="min-w-0 flex-1">
            <h2
              id="episode-editor-title"
              className="flex flex-wrap items-center gap-2 text-lg font-bold text-[#1A2423]"
            >
              <span>
                {mode === 'create'
                  ? 'Add Previous Admission Episode'
                  : `Episode #${episode?.episodeSequence ?? '—'} — ${patientName}`}
              </span>
              <Badge variant="brand" className="font-mono">
                {patientId}
              </Badge>
              {episode ? (
                <Badge
                  variant={
                    episode.isCurrentActive
                      ? 'success'
                      : episode.isHistorical
                        ? 'neutral'
                        : 'brand'
                  }
                >
                  {episode.isCurrentActive
                    ? 'Current Active'
                    : episode.isHistorical
                      ? 'Historical'
                      : 'Latest Discharged'}
                </Badge>
              ) : null}
            </h2>
            <p className="mt-1 text-xs text-[#4A5D5B]">
              {mode === 'create'
                ? 'Add a historical admission stay. Episodes are ordered chronologically, cannot overlap, and archived patient B2 archives are automatically refreshed.'
                : episode?.isPatientArchived
                  ? 'Archived patient episode. Saving refreshes the Backblaze B2 archive object with all episodes and replaces the older object.'
                  : episode?.isCurrentActive
                    ? 'Current active admission episode. Edits to summary fields also synchronize with the active patient dossier.'
                    : 'Historical admission episode. Edits synchronize automatically with #06 Previous Treatment Periods on the active dossier.'}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="shrink-0"
            onClick={onClose}
            aria-label="Close episode modal"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <form
          id="episode-editor-form"
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-5 p-5"
        >
          {error ? <Alert variant="destructive">{error}</Alert> : null}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="ep-adm-date">
                Admission Date <span className="text-[#BA1A1A]">*</span>
              </Label>
              <Input
                id="ep-adm-date"
                type="date"
                disabled={isReadOnly}
                required
                className="tabular-nums"
                value={form.admissionDate}
                onChange={(e) => updateField('admissionDate', e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ep-dis-date">
                Discharge Date
                {form.admissionStatus === 'Discharged' ? (
                  <span className="text-[#BA1A1A]"> *</span>
                ) : null}
              </Label>
              <Input
                id="ep-dis-date"
                type="date"
                disabled={isReadOnly}
                required={form.admissionStatus === 'Discharged' || isMustBeDischarged}
                className="tabular-nums"
                value={form.dischargeDate}
                onChange={(e) => updateField('dischargeDate', e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ep-status">Episode Status</Label>
              <select
                id="ep-status"
                disabled={isReadOnly || isMustBeDischarged}
                value={isMustBeDischarged ? 'Discharged' : form.admissionStatus}
                onChange={(e) => updateField('admissionStatus', e.target.value)}
                className={SELECT_CLASSES}
              >
                <option value="Admitted">Admitted</option>
                <option value="Active">Active</option>
                <option value="Follow-Up">Follow-Up</option>
                <option value="Discharged">Discharged</option>
              </select>
              {isMustBeDischarged ? (
                <p className="text-[11px] text-[#4A5D5B]">
                  Only the latest episode can be active; earlier episodes must remain Discharged.
                </p>
              ) : isDischargeBlockedByDues ? (
                <Alert variant="warning" className="mt-1.5 text-[11px]">
                  Pending dues of ₹
                  {patientPendingDueInr.toLocaleString('en-IN', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}{' '}
                  must be cleared before marking this episode Discharged
                  (advance credit is permitted).
                </Alert>
              ) : null}
            </div>
            <div className="space-y-1">
              <Label htmlFor="ep-days">Total Treatment Days</Label>
              <Input
                id="ep-days"
                type="number"
                disabled={isReadOnly}
                placeholder="Auto-calculated"
                className="tabular-nums"
                value={form.totalTreatmentDays}
                onChange={(e) =>
                  updateField('totalTreatmentDays', e.target.value)
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ep-type">Admission Type</Label>
              <select
                id="ep-type"
                disabled={isReadOnly}
                value={form.admissionType}
                onChange={(e) => updateField('admissionType', e.target.value)}
                className={SELECT_CLASSES}
              >
                <option value="">Select admission type</option>
                <option value="Voluntary">Voluntary</option>
                <option value="Family-Assisted">Family-Assisted</option>
                <option value="Medical Detox">Medical Detox</option>
                <option value="Outpatient">Outpatient</option>
                {form.admissionType &&
                ![
                  'Voluntary',
                  'Family-Assisted',
                  'Medical Detox',
                  'Outpatient',
                ].includes(form.admissionType) ? (
                  <option value={form.admissionType}>
                    {form.admissionType}
                  </option>
                ) : null}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ep-main-addiction">Main Addiction</Label>
              <Input
                id="ep-main-addiction"
                disabled={isReadOnly}
                value={form.mainAddiction}
                onChange={(e) => updateField('mainAddiction', e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ep-counsellor">Assigned Counsellor</Label>
              <Input
                id="ep-counsellor"
                disabled={isReadOnly}
                value={form.assignedCounsellor}
                onChange={(e) =>
                  updateField('assignedCounsellor', e.target.value)
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ep-room">Room / Bed No.</Label>
              <Input
                id="ep-room"
                disabled={isReadOnly}
                value={form.assignedRoomBedNo}
                onChange={(e) =>
                  updateField('assignedRoomBedNo', e.target.value)
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ep-followup">Follow-up Appointment Date</Label>
              <Input
                id="ep-followup"
                type="date"
                disabled={isReadOnly}
                className="tabular-nums"
                value={form.followUpAppointmentDate}
                onChange={(e) =>
                  updateField('followUpAppointmentDate', e.target.value)
                }
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="ep-adm-reason">Reason for Admission</Label>
              <textarea
                id="ep-adm-reason"
                rows={2}
                disabled={isReadOnly}
                className={TEXTAREA_CLASSES}
                value={form.reasonForAdmission}
                onChange={(e) =>
                  updateField('reasonForAdmission', e.target.value)
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ep-dis-reason">Reason for Discharge</Label>
              <textarea
                id="ep-dis-reason"
                rows={2}
                disabled={isReadOnly}
                className={TEXTAREA_CLASSES}
                value={form.reasonForDischarge}
                onChange={(e) =>
                  updateField('reasonForDischarge', e.target.value)
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ep-counsellor-remarks">
                Counsellor&apos;s Final Remarks
              </Label>
              <textarea
                id="ep-counsellor-remarks"
                rows={2}
                disabled={isReadOnly}
                className={TEXTAREA_CLASSES}
                value={form.counsellorFinalRemarks}
                onChange={(e) =>
                  updateField('counsellorFinalRemarks', e.target.value)
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ep-doctor-remarks">
                Doctor&apos;s Final Remarks
              </Label>
              <textarea
                id="ep-doctor-remarks"
                rows={2}
                disabled={isReadOnly}
                className={TEXTAREA_CLASSES}
                value={form.doctorFinalRemarks}
                onChange={(e) =>
                  updateField('doctorFinalRemarks', e.target.value)
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ep-aftercare">Aftercare Plan</Label>
              <textarea
                id="ep-aftercare"
                rows={2}
                disabled={isReadOnly}
                className={TEXTAREA_CLASSES}
                value={form.aftercarePlan}
                onChange={(e) => updateField('aftercarePlan', e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ep-handover">Family Handover Details</Label>
              <textarea
                id="ep-handover"
                rows={2}
                disabled={isReadOnly}
                className={TEXTAREA_CLASSES}
                value={form.familyHandoverDetails}
                onChange={(e) =>
                  updateField('familyHandoverDetails', e.target.value)
                }
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="ep-medications">Medication Records</Label>
              <textarea
                id="ep-medications"
                rows={3}
                disabled={isReadOnly}
                className={TEXTAREA_CLASSES}
                value={form.medicationRecords}
                onChange={(e) =>
                  updateField('medicationRecords', e.target.value)
                }
              />
            </div>
          </div>

          {/* Expandable Full 6-Section Clinical Snapshot Editor */}
          <div className="rounded-lg border border-[#D8E3E1] bg-[#F8FAF9]">
            <button
              type="button"
              onClick={() => setSnapshotExpanded((prev) => !prev)}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-semibold text-[#1E5F5B]"
            >
              <span>
                Detailed Clinical &amp; History Snapshot (All Additional
                Admission Sections)
              </span>
              {snapshotExpanded ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </button>
            {snapshotExpanded ? (
              <div className="space-y-4 border-t border-[#D8E3E1] bg-white p-4">
                {ADMISSION_SECTIONS.map((sec) => {
                  const extraFields = sec.fields.filter(
                    (f) => !SUMMARY_SYNC_KEYS.has(f.key),
                  );
                  if (extraFields.length === 0) return null;
                  return (
                    <div key={sec.id} className="space-y-2">
                      <p className="text-xs font-bold uppercase tracking-wide text-[#4A5D5B]">
                        {sec.number}. {sec.title}
                      </p>
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {extraFields.map((field) => {
                          const val = snapshotMap[field.key] ?? '';
                          return (
                            <div
                              key={field.key}
                              className={
                                field.fullWidth
                                  ? 'space-y-1 sm:col-span-2 lg:col-span-3'
                                  : 'space-y-1'
                              }
                            >
                              <Label htmlFor={`ep-snap-${field.key}`}>
                                {field.label}
                              </Label>
                              {field.inputType === 'textarea' ? (
                                <textarea
                                  id={`ep-snap-${field.key}`}
                                  rows={2}
                                  disabled={isReadOnly}
                                  className={TEXTAREA_CLASSES}
                                  value={val}
                                  onChange={(e) =>
                                    updateSnapshotField(
                                      field.key,
                                      e.target.value,
                                    )
                                  }
                                />
                              ) : (
                                <Input
                                  id={`ep-snap-${field.key}`}
                                  type={
                                    field.inputType === 'select'
                                      ? 'text'
                                      : field.inputType
                                  }
                                  disabled={isReadOnly}
                                  value={val}
                                  onChange={(e) =>
                                    updateSnapshotField(
                                      field.key,
                                      e.target.value,
                                    )
                                  }
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#D8E3E1] pt-4">
            <Button type="button" variant="outline" onClick={onClose}>
              <X className="h-4 w-4" />
              <span>{isReadOnly ? 'Close' : 'Cancel'}</span>
            </Button>
            {!isReadOnly ? (
              <Button type="submit" disabled={saving}>
                <Save className="h-4 w-4" />
                <span>
                  {saving
                    ? 'Saving...'
                    : mode === 'create'
                      ? 'Add Episode'
                      : 'Save Episode Changes'}
                </span>
              </Button>
            ) : null}
          </div>
        </form>
      </div>

      <ArchiveOperationBusyModal
        open={busyState.open}
        initialRetryAfterSeconds={busyState.retryAfterSeconds}
        initialActiveOperation={busyState.activeOperation}
        onClose={() =>
          setBusyState({
            open: false,
            retryAfterSeconds: 30,
            activeOperation: null,
          })
        }
        onRetry={async () => {
          setBusyState((prev) => ({ ...prev, open: false }));
          const formEl = document.getElementById(
            'episode-editor-form',
          ) as HTMLFormElement | null;
          formEl?.requestSubmit();
        }}
      />
    </div>
  );
}
