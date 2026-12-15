import * as React from 'react';
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Mail,
  MessageSquarePlus,
  Phone,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import {
  ENQUIRY_STATUS_OPTIONS,
  EnquiryCategoryBadge,
  EnquiryStatusBadge,
  formatEnquiryDate,
} from '@/components/enquiries/enquiry-badges';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/context/auth-context';
import {
  ApiClientError,
  createEnquiryFollowUp,
  fetchAdminEnquiryById,
  fetchEnquiryAssignees,
  updateAdminEnquiry,
} from '@/lib/api-client';
import type {
  AdminEnquiryDetailView,
  EnquiryStatus,
  StaffActorRef,
} from '@/types/enquiries';

const SELECT_CLASSES =
  'h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

export function EnquiryDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { hasPermission } = useAuth();
  const canUpdate = hasPermission('enquiry:update');

  const [enquiry, setEnquiry] = React.useState<AdminEnquiryDetailView | null>(
    null,
  );
  const [assignees, setAssignees] = React.useState<StaffActorRef[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = React.useState<string | null>(
    null,
  );

  // Assignment / status controls
  const [selectedStatus, setSelectedStatus] =
    React.useState<EnquiryStatus>('NEW');
  const [selectedAssigneeId, setSelectedAssigneeId] =
    React.useState<string>('');
  const [savingMeta, setSavingMeta] = React.useState(false);

  // Follow-up note form
  const [note, setNote] = React.useState('');
  const [followUpStatus, setFollowUpStatus] = React.useState<
    EnquiryStatus | ''
  >('');
  const [followUpDate, setFollowUpDate] = React.useState('');
  const [submittingNote, setSubmittingNote] = React.useState(false);

  React.useEffect(() => {
    void fetchEnquiryAssignees()
      .then(setAssignees)
      .catch(() => setAssignees([]));
  }, []);

  React.useEffect(() => {
    if (!id) return;
    let active = true;
    setLoading(true);
    setError(null);

    void fetchAdminEnquiryById(id)
      .then((detail) => {
        if (!active) return;
        setEnquiry(detail);
        setSelectedStatus(detail.status);
        setSelectedAssigneeId(detail.assignedToId ?? '');
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load enquiry detail.',
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [id]);

  async function handleSaveMeta(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enquiry || !canUpdate) return;
    setSavingMeta(true);
    setError(null);
    setFeedbackMessage(null);

    try {
      const updated = await updateAdminEnquiry(enquiry.id, {
        status: selectedStatus,
        assignedToId: selectedAssigneeId || null,
      });
      setEnquiry(updated);
      setSelectedStatus(updated.status);
      setSelectedAssigneeId(updated.assignedToId ?? '');
      setFeedbackMessage('Enquiry status and assignee saved.');
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to update enquiry.',
      );
    } finally {
      setSavingMeta(false);
    }
  }

  async function handleAddFollowUp(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enquiry || !canUpdate) return;
    const trimmed = note.trim();
    if (trimmed.length < 2) {
      setError('Follow-up note must be at least 2 characters long.');
      return;
    }

    setSubmittingNote(true);
    setError(null);
    setFeedbackMessage(null);

    try {
      const result = await createEnquiryFollowUp(enquiry.id, {
        note: trimmed,
        ...(followUpStatus ? { newStatus: followUpStatus } : {}),
        ...(followUpDate
          ? { followUpDate: new Date(`${followUpDate}T09:00:00`).toISOString() }
          : {}),
      });

      setEnquiry((prev) =>
        prev
          ? {
              ...prev,
              status: result.enquiryStatus,
              followUpCount: prev.followUpCount + 1,
              followUps: [result.followUp, ...prev.followUps],
            }
          : prev,
      );
      setSelectedStatus(result.enquiryStatus);
      setNote('');
      setFollowUpStatus('');
      setFollowUpDate('');
      setFeedbackMessage('Follow-up note added to case timeline.');
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to add follow-up note.',
      );
    } finally {
      setSubmittingNote(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-lg border border-[#D8E3E1] bg-white p-8 text-center text-sm text-[#4A5D5B]">
        Loading confidential enquiry record...
      </div>
    );
  }

  if (!enquiry) {
    return (
      <div className="space-y-4">
        <Link
          to="/enquiries"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#1E5F5B] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Enquiries Inbox
        </Link>
        <Alert variant="destructive">
          <span>{error ?? 'Enquiry record could not be found.'}</span>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Breadcrumb & Header */}
      <div className="space-y-3">
        <Link
          to="/enquiries"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#1E5F5B] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Enquiries Inbox
        </Link>

        <div className="flex flex-col gap-3 rounded-lg border border-[#D8E3E1] bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-mono text-2xl font-bold text-[#1A2423] tabular-nums">
                {enquiry.referenceCode}
              </h1>
              <EnquiryStatusBadge status={enquiry.status} />
              <EnquiryCategoryBadge category={enquiry.category} />
            </div>
            <p className="mt-1 text-xs text-[#4A5D5B] tabular-nums">
              Submitted {formatEnquiryDate(enquiry.createdAt)}
              {enquiry.sourcePage ? ` • Source: ${enquiry.sourcePage}` : ''}
            </p>
          </div>
          <div className="text-xs text-[#4A5D5B]">
            Assigned:{' '}
            <span className="font-semibold text-[#1A2423]">
              {enquiry.assignedTo?.fullName ?? 'Unassigned'}
            </span>
          </div>
        </div>
      </div>

      {error ? (
        <Alert variant="destructive">
          <span>{error}</span>
        </Alert>
      ) : null}

      {feedbackMessage ? (
        <Alert variant="success">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{feedbackMessage}</span>
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left Column: Enquirer Details, Message, Timeline */}
        <div className="lg:col-span-7 space-y-6">
          <Card>
            <CardHeader className="border-b border-[#F1F5F9] pb-4">
              <CardTitle className="text-base">
                Enquirer &amp; Contact Information
              </CardTitle>
              <CardDescription>
                Non-EHR intake submission stored with explicit user consent
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                    Enquirer Name
                  </p>
                  <p className="mt-1 text-sm font-semibold text-[#1A2423]">
                    {enquiry.enquirerName}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                    Relationship
                  </p>
                  <p className="mt-1 text-sm font-medium text-[#1A2423]">
                    {enquiry.relationship}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                    Phone Number
                  </p>
                  <p className="mt-1 inline-flex items-center gap-1.5 text-sm font-medium text-[#1E5F5B] tabular-nums">
                    <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                    <a href={`tel:${enquiry.phone}`} className="hover:underline">
                      {enquiry.phone}
                    </a>
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                    Email Address
                  </p>
                  {enquiry.email ? (
                    <p className="mt-1 inline-flex items-center gap-1.5 text-sm font-medium text-[#1E5F5B]">
                      <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                      <a
                        href={`mailto:${enquiry.email}`}
                        className="hover:underline"
                      >
                        {enquiry.email}
                      </a>
                    </p>
                  ) : (
                    <p className="mt-1 text-sm text-[#4A5D5B]">Not provided</p>
                  )}
                </div>
                <div>
                  <p className="text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                    Preferred Contact Method
                  </p>
                  <p className="mt-1 text-sm font-medium text-[#1A2423]">
                    {enquiry.preferredContactMethod}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                    Consent &amp; Retention
                  </p>
                  <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-[#065F46]">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    Consent recorded {formatEnquiryDate(enquiry.consentAt)}
                  </p>
                </div>
              </div>

              <div className="border-t border-[#F1F5F9] pt-4">
                <p className="text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                  Enquirer Message
                </p>
                <div className="mt-2 rounded-md border border-[#D8E3E1] bg-[#F8FAF9] p-3.5 text-sm leading-relaxed whitespace-pre-wrap text-[#1A2423]">
                  {enquiry.message}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Follow-up Timeline */}
          <Card>
            <CardHeader className="border-b border-[#F1F5F9] pb-4">
              <CardTitle className="text-base">
                Follow-Up Timeline ({enquiry.followUps.length})
              </CardTitle>
              <CardDescription>
                Chronological staff follow-up notes and status transitions
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4">
              {enquiry.followUps.length === 0 ? (
                <p className="text-sm text-[#4A5D5B]">
                  No follow-up notes logged yet.
                </p>
              ) : (
                <ol className="space-y-4">
                  {enquiry.followUps.map((entry) => (
                    <li
                      key={entry.id}
                      className="rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-4 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-semibold text-[#1A2423]">
                          {entry.author.fullName}{' '}
                          <span className="font-normal text-[#4A5D5B]">
                            ({entry.author.email})
                          </span>
                        </div>
                        <span className="tabular-nums text-xs text-[#4A5D5B]">
                          {formatEnquiryDate(entry.createdAt)}
                        </span>
                      </div>

                      {entry.newStatus ? (
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#4A5D5B]">
                          <span>Status transition:</span>
                          {entry.previousStatus ? (
                            <EnquiryStatusBadge status={entry.previousStatus} />
                          ) : null}
                          <span>→</span>
                          <EnquiryStatusBadge status={entry.newStatus} />
                        </div>
                      ) : null}

                      <p className="text-sm leading-relaxed whitespace-pre-wrap text-[#1A2423]">
                        {entry.note}
                      </p>

                      {entry.followUpDate ? (
                        <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E5F5B] tabular-nums">
                          <CalendarClock
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          Next scheduled follow-up:{' '}
                          {formatEnquiryDate(entry.followUpDate)}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Update Controls & Add Note */}
        <div className="lg:col-span-5 space-y-6">
          <Card>
            <CardHeader className="border-b border-[#F1F5F9] pb-4">
              <CardTitle className="flex items-center gap-2 text-base">
                <UserCheck className="h-4 w-4 text-[#1E5F5B]" aria-hidden="true" />
                <span>Status &amp; Staff Assignment</span>
              </CardTitle>
              <CardDescription>
                Manage workflow status and responsible staff member
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4">
              <form onSubmit={handleSaveMeta} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="detail-status">Workflow Status</Label>
                  <select
                    id="detail-status"
                    className={SELECT_CLASSES}
                    value={selectedStatus}
                    disabled={!canUpdate || savingMeta}
                    onChange={(e) =>
                      setSelectedStatus(e.target.value as EnquiryStatus)
                    }
                  >
                    {ENQUIRY_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="detail-assignee">Assigned Staff</Label>
                  <select
                    id="detail-assignee"
                    className={SELECT_CLASSES}
                    value={selectedAssigneeId}
                    disabled={!canUpdate || savingMeta}
                    onChange={(e) => setSelectedAssigneeId(e.target.value)}
                  >
                    <option value="">Unassigned</option>
                    {assignees.map((staff) => (
                      <option key={staff.id} value={staff.id}>
                        {staff.fullName} ({staff.email})
                      </option>
                    ))}
                  </select>
                </div>

                {canUpdate ? (
                  <Button
                    type="submit"
                    className="w-full"
                    disabled={savingMeta}
                  >
                    {savingMeta ? 'Saving...' : 'Save Status & Assignment'}
                  </Button>
                ) : (
                  <p className="text-xs text-[#4A5D5B]">
                    Read-only view (requires <code>enquiry:update</code> permission).
                  </p>
                )}
              </form>
            </CardContent>
          </Card>

          {canUpdate ? (
            <Card>
              <CardHeader className="border-b border-[#F1F5F9] pb-4">
                <CardTitle className="flex items-center gap-2 text-base">
                  <MessageSquarePlus
                    className="h-4 w-4 text-[#1E5F5B]"
                    aria-hidden="true"
                  />
                  <span>Add Follow-Up Note</span>
                </CardTitle>
                <CardDescription>
                  Appends an immutable entry to the timeline and optionally
                  updates status
                </CardDescription>
              </CardHeader>
              <CardContent className="pt-4">
                <form onSubmit={handleAddFollowUp} className="space-y-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="followup-note" requiredMark>
                        Follow-Up Note
                      </Label>
                      <span className="tabular-nums text-xs text-[#4A5D5B]">
                        {note.length} / 2000
                      </span>
                    </div>
                    <textarea
                      id="followup-note"
                      rows={4}
                      maxLength={2000}
                      required
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Summarize contact attempt, guidance shared, or next communication step..."
                      className="w-full rounded-md border border-[#D8E3E1] bg-white p-3 text-sm text-[#1A2423] placeholder:text-[#4A5D5B]/60 focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="followup-status">
                        Transition Status (Optional)
                      </Label>
                      <select
                        id="followup-status"
                        className={SELECT_CLASSES}
                        value={followUpStatus}
                        onChange={(e) =>
                          setFollowUpStatus(
                            e.target.value as EnquiryStatus | '',
                          )
                        }
                      >
                        <option value="">Keep current status</option>
                        {ENQUIRY_STATUS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="followup-date">
                        Next Follow-Up Date (Optional)
                      </Label>
                      <Input
                        id="followup-date"
                        type="date"
                        value={followUpDate}
                        onChange={(e) => setFollowUpDate(e.target.value)}
                      />
                    </div>
                  </div>

                  <Button
                    type="submit"
                    className="w-full"
                    disabled={submittingNote}
                  >
                    {submittingNote ? 'Recording Note...' : 'Record Follow-Up Note'}
                  </Button>
                </form>
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
