import * as React from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Globe,
  ImagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { ContentStatusBadge } from '@/components/cms/ContentStatusBadge';
import { MediaPickerModal } from '@/components/media/MediaPickerModal';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  ApiClientError,
  createAdminStaff,
  deleteAdminStaff,
  fetchAdminStaff,
  publishAdminStaff,
  reorderAdminStaff,
  unpublishAdminStaff,
  updateAdminStaff,
} from '@/lib/api-client';
import {
  CONTENT_STATUS_OPTIONS,
  formatAdminTimestamp,
  type ActiveMediaRefView,
  type AdminStaffMemberView,
  type ContentStatus,
  type StaffFilterParams,
} from '@/types/cms';
import type { MediaAssetView } from '@/types/media';

const SELECT_CLASSES =
  'h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const TEXTAREA_CLASSES =
  'w-full rounded-md border border-[#D8E3E1] bg-white px-3 py-2 text-sm text-[#1A2423] placeholder:text-[#7A8C89] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const INITIAL_FILTERS: StaffFilterParams = {
  page: 1,
  limit: 20,
  search: '',
  status: '',
  qualificationsVerified: '',
};

interface StaffFormState {
  fullName: string;
  designation: string;
  qualifications: string;
  qualificationsVerified: boolean;
  bio: string;
  displayOrder: string;
  photoMediaId: string | null;
  photoMedia: ActiveMediaRefView | null;
}

function emptyStaffForm(nextOrder: number): StaffFormState {
  return {
    fullName: '',
    designation: '',
    qualifications: '',
    qualificationsVerified: false,
    bio: '',
    displayOrder: String(nextOrder),
    photoMediaId: null,
    photoMedia: null,
  };
}

function formFromStaffMember(member: AdminStaffMemberView): StaffFormState {
  return {
    fullName: member.fullName,
    designation: member.designation,
    qualifications: member.qualifications ?? '',
    qualificationsVerified: member.qualificationsVerified,
    bio: member.bio,
    displayOrder: String(member.displayOrder),
    photoMediaId: member.photoMediaId,
    photoMedia: member.photoMedia,
  };
}

export function StaffAdminPage() {
  const [filters, setFilters] =
    React.useState<StaffFilterParams>(INITIAL_FILTERS);
  const [searchDraft, setSearchDraft] = React.useState('');
  const [members, setMembers] = React.useState<AdminStaffMemberView[]>([]);
  const [meta, setMeta] = React.useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = React.useState(true);
  const [reordering, setReordering] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [editingMember, setEditingMember] =
    React.useState<AdminStaffMemberView | null>(null);
  const [form, setForm] = React.useState<StaffFormState>(() =>
    emptyStaffForm(1),
  );
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submittingMode, setSubmittingMode] = React.useState<
    'save' | 'publish' | null
  >(null);
  const [pickerOpen, setPickerOpen] = React.useState(false);

  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(
    null,
  );

  const loadStaff = React.useCallback(
    async (activeFilters: StaffFilterParams) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchAdminStaff(activeFilters);
        setMembers(res.data);
        if (res.meta) setMeta(res.meta);
      } catch (err) {
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load staff profiles.',
        );
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  React.useEffect(() => {
    void loadStaff(filters);
  }, [filters, loadStaff]);

  React.useEffect(() => {
    if (!modalOpen || pickerOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && submittingMode === null) {
        setModalOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, pickerOpen, submittingMode]);

  function openCreateModal() {
    const maxOrder = members.reduce(
      (max, item) => Math.max(max, item.displayOrder),
      0,
    );
    setEditingMember(null);
    setForm(emptyStaffForm(maxOrder + 1));
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(member: AdminStaffMemberView) {
    setEditingMember(member);
    setForm(formFromStaffMember(member));
    setFormError(null);
    setModalOpen(true);
  }

  function validateForm(): number | null {
    if (form.fullName.trim().length < 2) {
      setFormError('Full name must be at least 2 characters long.');
      return null;
    }
    if (form.designation.trim().length < 2) {
      setFormError('Designation must be at least 2 characters long.');
      return null;
    }
    if (form.bio.trim().length < 5) {
      setFormError('Biography must be at least 5 characters long.');
      return null;
    }
    const order = Number.parseInt(form.displayOrder, 10);
    if (Number.isNaN(order) || order < 0 || order > 10000) {
      setFormError('Display order must be a whole number between 0 and 10000.');
      return null;
    }
    return order;
  }

  async function handleFormSubmit(publishAfterSave: boolean) {
    const parsedOrder = validateForm();
    if (parsedOrder === null) return;

    setSubmittingMode(publishAfterSave ? 'publish' : 'save');
    setFormError(null);
    setError(null);
    setNotice(null);

    try {
      const payload = {
        fullName: form.fullName.trim(),
        designation: form.designation.trim(),
        qualifications: form.qualifications.trim()
          ? form.qualifications.trim()
          : null,
        qualificationsVerified: form.qualificationsVerified,
        bio: form.bio.trim(),
        photoMediaId: form.photoMediaId,
        displayOrder: parsedOrder,
      };

      const saved = editingMember
        ? await updateAdminStaff(editingMember.id, payload)
        : await createAdminStaff(payload);

      if (publishAfterSave) {
        await publishAdminStaff(saved.id);
        setNotice(`Saved and published staff profile for "${saved.fullName}".`);
      } else {
        setNotice(
          editingMember
            ? `Updated staff profile for "${saved.fullName}".`
            : `Created draft staff profile for "${saved.fullName}".`,
        );
      }

      setModalOpen(false);
      await loadStaff(filters);
    } catch (err) {
      setFormError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to save staff profile.',
      );
    } finally {
      setSubmittingMode(null);
    }
  }

  async function handleToggleQualificationVerify(member: AdminStaffMemberView) {
    setBusyId(member.id);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateAdminStaff(member.id, {
        qualificationsVerified: !member.qualificationsVerified,
      });
      setMembers((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      setNotice(
        updated.qualificationsVerified
          ? `Verified qualifications for "${updated.fullName}".`
          : `Marked qualifications unverified for "${updated.fullName}" (hidden publicly).`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to update verification status.',
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handlePublishAction(
    member: AdminStaffMemberView,
    action: 'publish' | 'unpublish',
  ) {
    setBusyId(member.id);
    setError(null);
    setNotice(null);
    try {
      const updated =
        action === 'publish'
          ? await publishAdminStaff(member.id)
          : await unpublishAdminStaff(member.id);
      setMembers((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      setNotice(
        action === 'publish'
          ? `"${updated.fullName}" is now published.`
          : `"${updated.fullName}" has been unpublished.`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : `Unable to ${action} staff profile.`,
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleMoveMember(index: number, direction: -1 | 1) {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= members.length) return;

    const reordered = [...members];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);

    const baseOffset = (meta.page - 1) * meta.limit;
    const payloadItems = reordered.map((item, idx) => ({
      id: item.id,
      displayOrder: baseOffset + idx + 1,
    }));

    setReordering(true);
    setError(null);
    setNotice(null);
    try {
      await reorderAdminStaff(payloadItems);
      setNotice('Updated staff display order.');
      await loadStaff(filters);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to reorder staff profiles.',
      );
    } finally {
      setReordering(false);
    }
  }

  async function handleDelete(member: AdminStaffMemberView) {
    setBusyId(member.id);
    setError(null);
    setNotice(null);
    try {
      await deleteAdminStaff(member.id);
      setConfirmDeleteId(null);
      setNotice(`Removed staff profile for "${member.fullName}".`);
      await loadStaff(filters);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to delete staff profile.',
      );
    } finally {
      setBusyId(null);
    }
  }

  function handleSearchSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilters((prev) => ({ ...prev, search: searchDraft.trim(), page: 1 }));
  }

  function handleResetFilters() {
    setSearchDraft('');
    setFilters(INITIAL_FILTERS);
  }

  function handlePhotoSelected(asset: MediaAssetView) {
    setForm((prev) => ({
      ...prev,
      photoMediaId: asset.id,
      photoMedia: {
        id: asset.id,
        publicUrl: asset.publicUrl,
        altText: asset.altText,
        width: asset.width,
        height: asset.height,
        focusX: asset.focusX,
        focusY: asset.focusY,
        zoom: asset.zoom,
      },
    }));
    setPickerOpen(false);
  }

  const canInlineReorder =
    !filters.search &&
    !filters.status &&
    !filters.qualificationsVerified &&
    members.length > 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold text-[#1A2423]">
            Staff &amp; Leadership Profiles
          </h2>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Manage team bios, photos, display order, and qualification
            verification. Unverified qualifications are automatically hidden on
            the public website.
          </p>
        </div>

        <Button type="button" onClick={openCreateModal}>
          <Plus className="h-4 w-4" />
          Add Staff Member
        </Button>
      </div>

      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      {/* Filter bar */}
      <Card>
        <CardContent className="p-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <form
              onSubmit={handleSearchSubmit}
              className="flex gap-2 md:col-span-5"
            >
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7A8C89]" />
                <Input
                  value={searchDraft}
                  onChange={(e) => setSearchDraft(e.target.value)}
                  placeholder="Search by full name or designation..."
                  className="pl-9"
                  aria-label="Search staff members"
                />
              </div>
              <Button type="submit" variant="outline">
                Search
              </Button>
            </form>

            <div className="md:col-span-3">
              <select
                value={filters.status ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    status: e.target.value as ContentStatus | '',
                    page: 1,
                  }))
                }
                aria-label="Filter by publish status"
                className={SELECT_CLASSES}
              >
                <option value="">All Statuses</option>
                {CONTENT_STATUS_OPTIONS.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <select
                value={filters.qualificationsVerified ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    qualificationsVerified: e.target.value as
                      | ''
                      | 'true'
                      | 'false',
                    page: 1,
                  }))
                }
                aria-label="Filter by qualification verification"
                className={SELECT_CLASSES}
              >
                <option value="">All Qualification States</option>
                <option value="true">Verified Qualifications</option>
                <option value="false">Unverified Qualifications</option>
              </select>
            </div>

            <div className="flex justify-end md:col-span-1">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={handleResetFilters}
                aria-label="Reset filters"
                title="Reset filters"
              >
                <RotateCcw className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-[#4A5D5B]">
            Loading staff profiles...
          </CardContent>
        </Card>
      ) : members.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-[#4A5D5B]">
            No staff profiles matched your current filters.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <Card className="hidden overflow-hidden md:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="border-b border-[#D8E3E1] bg-[#EEF4F3]/60 text-xs font-semibold uppercase tracking-wide text-[#4A5D5B]">
                  <tr>
                    <th className="px-4 py-3">Order</th>
                    <th className="px-4 py-3">Team Member</th>
                    <th className="px-4 py-3">Qualifications</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6ECEA] bg-white">
                  {members.map((member, index) => {
                    const isBusy = busyId === member.id || reordering;

                    return (
                      <tr key={member.id} className="hover:bg-[#F8FAF9]">
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-1">
                            <span className="w-7 text-xs font-semibold text-[#4A5D5B]">
                              #{member.displayOrder}
                            </span>
                            {canInlineReorder ? (
                              <div className="flex flex-col">
                                <button
                                  type="button"
                                  disabled={index === 0 || isBusy}
                                  onClick={() =>
                                    void handleMoveMember(index, -1)
                                  }
                                  aria-label={`Move ${member.fullName} up`}
                                  className="rounded p-0.5 text-[#4A5D5B] hover:bg-[#EEF4F3] disabled:opacity-30"
                                >
                                  <ArrowUp className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={
                                    index === members.length - 1 || isBusy
                                  }
                                  onClick={() =>
                                    void handleMoveMember(index, 1)
                                  }
                                  aria-label={`Move ${member.fullName} down`}
                                  className="rounded p-0.5 text-[#4A5D5B] hover:bg-[#EEF4F3] disabled:opacity-30"
                                >
                                  <ArrowDown className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ) : null}
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-3">
                            {member.photoMedia ? (
                              <img
                                src={member.photoMedia.publicUrl}
                                alt={member.photoMedia.altText}
                                className="h-11 w-11 shrink-0 rounded-full border border-[#D8E3E1] object-cover"
                              />
                            ) : (
                              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#D8E3E1] bg-[#EEF4F3] text-[#1E5F5B]">
                                <UserRound className="h-5 w-5" />
                              </div>
                            )}
                            <div>
                              <p className="font-semibold text-[#1A2423]">
                                {member.fullName}
                              </p>
                              <p className="text-xs text-[#4A5D5B]">
                                {member.designation}
                              </p>
                            </div>
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="space-y-1">
                            {member.qualifications ? (
                              <p className="text-xs text-[#1A2423]">
                                {member.qualifications}
                              </p>
                            ) : (
                              <p className="text-xs italic text-[#7A8C89]">
                                No qualifications entered
                              </p>
                            )}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleToggleQualificationVerify(member)
                              }
                              className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium"
                              title="Click to toggle qualification verification"
                            >
                              {member.qualificationsVerified ? (
                                <Badge variant="success">
                                  <ShieldCheck className="h-3 w-3" />
                                  Verified (Public)
                                </Badge>
                              ) : (
                                <Badge variant="warning">
                                  <ShieldAlert className="h-3 w-3" />
                                  Unverified (Hidden)
                                </Badge>
                              )}
                            </button>
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <ContentStatusBadge status={member.status} />
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => openEditModal(member)}
                              disabled={isBusy}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </Button>

                            {member.status !== 'PUBLISHED' ? (
                              <Button
                                type="button"
                                size="sm"
                                disabled={isBusy}
                                onClick={() =>
                                  void handlePublishAction(member, 'publish')
                                }
                              >
                                <Globe className="h-3.5 w-3.5" />
                                Publish
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={isBusy}
                                onClick={() =>
                                  void handlePublishAction(member, 'unpublish')
                                }
                              >
                                Unpublish
                              </Button>
                            )}

                            {confirmDeleteId === member.id ? (
                              <div className="flex items-center gap-1">
                                <Button
                                  type="button"
                                  variant="destructive"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => void handleDelete(member)}
                                >
                                  Confirm
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteId(null)}
                                >
                                  Cancel
                                </Button>
                              </div>
                            ) : (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label={`Delete ${member.fullName}`}
                                onClick={() => setConfirmDeleteId(member.id)}
                              >
                                <Trash2 className="h-4 w-4 text-[#991B1B]" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Mobile cards */}
          <div className="space-y-3 md:hidden">
            {members.map((member) => {
              const isBusy = busyId === member.id || reordering;

              return (
                <Card key={member.id}>
                  <CardContent className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3">
                        {member.photoMedia ? (
                          <img
                            src={member.photoMedia.publicUrl}
                            alt={member.photoMedia.altText}
                            className="h-10 w-10 rounded-full border border-[#D8E3E1] object-cover"
                          />
                        ) : (
                          <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[#D8E3E1] bg-[#EEF4F3] text-[#1E5F5B]">
                            <UserRound className="h-4 w-4" />
                          </div>
                        )}
                        <div>
                          <p className="font-semibold text-[#1A2423]">
                            {member.fullName}
                          </p>
                          <p className="text-xs text-[#4A5D5B]">
                            {member.designation} · Order #{member.displayOrder}
                          </p>
                        </div>
                      </div>
                      <ContentStatusBadge status={member.status} />
                    </div>

                    {member.qualifications ? (
                      <p className="text-xs text-[#4A5D5B]">
                        {member.qualifications}
                      </p>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-2">
                      {member.qualificationsVerified ? (
                        <Badge variant="success">Verified (Public)</Badge>
                      ) : (
                        <Badge variant="warning">Unverified (Hidden)</Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => openEditModal(member)}
                      >
                        Edit
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isBusy}
                        onClick={() =>
                          void handleToggleQualificationVerify(member)
                        }
                      >
                        {member.qualificationsVerified
                          ? 'Unverify Qual.'
                          : 'Verify Qual.'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={isBusy}
                        onClick={() =>
                          void handlePublishAction(
                            member,
                            member.status === 'PUBLISHED'
                              ? 'unpublish'
                              : 'publish',
                          )
                        }
                      >
                        {member.status === 'PUBLISHED'
                          ? 'Unpublish'
                          : 'Publish'}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {meta.totalPages > 1 ? (
            <div className="flex items-center justify-between text-xs text-[#4A5D5B]">
              <span>
                Page {meta.page} of {meta.totalPages} ({meta.total} total)
              </span>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={meta.page <= 1}
                  onClick={() =>
                    setFilters((prev) => ({
                      ...prev,
                      page: (prev.page ?? 1) - 1,
                    }))
                  }
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={meta.page >= meta.totalPages}
                  onClick={() =>
                    setFilters((prev) => ({
                      ...prev,
                      page: (prev.page ?? 1) + 1,
                    }))
                  }
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2423]/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="staff-modal-title"
        >
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-[#D8E3E1] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E6ECEA] px-5 py-4">
              <div>
                <h3
                  id="staff-modal-title"
                  className="text-base font-semibold text-[#1A2423]"
                >
                  {editingMember
                    ? `Edit Staff Profile: ${editingMember.fullName}`
                    : 'Add Staff Profile'}
                </h3>
                {editingMember ? (
                  <p className="text-xs text-[#4A5D5B]">
                    Updated {formatAdminTimestamp(editingMember.updatedAt)}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() =>
                  submittingMode === null ? setModalOpen(false) : undefined
                }
                aria-label="Close staff modal"
                className="rounded-md p-1.5 text-[#4A5D5B] hover:bg-[#EEF4F3] hover:text-[#1A2423]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {formError ? <Alert variant="destructive">{formError}</Alert> : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="staff-name">Full Name *</Label>
                  <Input
                    id="staff-name"
                    value={form.fullName}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, fullName: e.target.value }))
                    }
                    maxLength={150}
                    placeholder="Official verified name"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="staff-designation">Designation / Role *</Label>
                  <Input
                    id="staff-designation"
                    value={form.designation}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        designation: e.target.value,
                      }))
                    }
                    maxLength={150}
                    placeholder="e.g., Senior Counsellor"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="staff-qualifications">Qualifications</Label>
                  <Input
                    id="staff-qualifications"
                    value={form.qualifications}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        qualifications: e.target.value,
                      }))
                    }
                    maxLength={255}
                    placeholder="Optional verified credentials (e.g., M.Sc. Psychology)"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="staff-order">Display Order</Label>
                  <Input
                    id="staff-order"
                    type="number"
                    min={0}
                    max={10000}
                    value={form.displayOrder}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        displayOrder: e.target.value,
                      }))
                    }
                  />
                </div>
              </div>

              <div className="rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-4">
                <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[#1A2423]">
                  <input
                    type="checkbox"
                    checked={form.qualificationsVerified}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        qualificationsVerified: e.target.checked,
                      }))
                    }
                    className="mt-0.5 h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B] focus:ring-[#1E5F5B]"
                  />
                  <span>
                    <strong className="block">Qualifications Verified</strong>
                    <span className="text-xs text-[#4A5D5B]">
                      When unchecked, qualifications remain saved internally but
                      are hidden from the public website API (`GET /api/v1/staff`).
                    </span>
                  </span>
                </label>
              </div>

              <div className="space-y-1.5">
                <Label>Staff Photo</Label>
                <div className="flex items-center gap-3 rounded-md border border-[#D8E3E1] bg-[#F8FAF9] p-3">
                  {form.photoMedia ? (
                    <img
                      src={form.photoMedia.publicUrl}
                      alt={form.photoMedia.altText}
                      className="h-12 w-12 shrink-0 rounded-full border border-[#D8E3E1] object-cover"
                    />
                  ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[#D8E3E1] bg-white text-[#7A8C89]">
                      <UserRound className="h-5 w-5" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1 text-xs text-[#4A5D5B]">
                    {form.photoMedia
                      ? form.photoMedia.altText
                      : 'No portrait selected (optional)'}
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setPickerOpen(true)}
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      {form.photoMedia ? 'Change Photo' : 'Select Photo'}
                    </Button>
                    {form.photoMedia ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            photoMediaId: null,
                            photoMedia: null,
                          }))
                        }
                      >
                        Remove
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="staff-bio">Biography *</Label>
                <textarea
                  id="staff-bio"
                  rows={5}
                  value={form.bio}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, bio: e.target.value }))
                  }
                  maxLength={10000}
                  placeholder="Verified professional background and role within the foundation."
                  className={TEXTAREA_CLASSES}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#E6ECEA] px-5 py-3.5">
              <Button
                type="button"
                variant="outline"
                onClick={() => setModalOpen(false)}
                disabled={submittingMode !== null}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleFormSubmit(false)}
                disabled={submittingMode !== null}
              >
                <Save className="h-3.5 w-3.5" />
                {submittingMode === 'save'
                  ? 'Saving...'
                  : editingMember
                    ? 'Save Changes'
                    : 'Save as Draft'}
              </Button>
              <Button
                type="button"
                onClick={() => void handleFormSubmit(true)}
                disabled={submittingMode !== null}
              >
                <Globe className="h-3.5 w-3.5" />
                {submittingMode === 'publish'
                  ? 'Publishing...'
                  : 'Save & Publish'}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <MediaPickerModal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={handlePhotoSelected}
        selectedMediaId={form.photoMediaId}
        defaultCategory="staff"
        title="Select Portrait from Media Library"
      />
    </div>
  );
}
