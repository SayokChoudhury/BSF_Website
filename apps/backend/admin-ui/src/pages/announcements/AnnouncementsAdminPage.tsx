import * as React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Globe,
  ImagePlus,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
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
import { useAuth } from '@/context/auth-context';
import {
  ApiClientError,
  createAdminAnnouncement,
  createPreviewToken,
  deleteAdminAnnouncement,
  fetchAdminAnnouncements,
  publishAdminAnnouncement,
  unpublishAdminAnnouncement,
  updateAdminAnnouncement,
} from '@/lib/api-client';
import {
  ANNOUNCEMENT_TYPE_OPTIONS,
  CONTENT_STATUS_OPTIONS,
  formatAdminTimestamp,
  slugifyValue,
  type ActiveMediaRefView,
  type AnnouncementFilterParams,
  type AnnouncementType,
  type AnnouncementView,
  type ContentStatus,
} from '@/types/cms';
import type { MediaAssetView } from '@/types/media';

const SELECT_CLASSES =
  'h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const TEXTAREA_CLASSES =
  'w-full rounded-md border border-[#D8E3E1] bg-white px-3 py-2 text-sm text-[#1A2423] placeholder:text-[#7A8C89] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const INITIAL_FILTERS: AnnouncementFilterParams = {
  page: 1,
  limit: 20,
  search: '',
  status: '',
  announcementType: '',
  isPinned: '',
};

interface AnnouncementFormState {
  title: string;
  slug: string;
  slugTouched: boolean;
  announcementType: AnnouncementType;
  eventStartLocal: string;
  summary: string;
  body: string;
  isPinned: boolean;
  coverMediaId: string | null;
  coverMedia: ActiveMediaRefView | null;
}

function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function emptyAnnouncementForm(): AnnouncementFormState {
  return {
    title: '',
    slug: '',
    slugTouched: false,
    announcementType: 'NOTICE',
    eventStartLocal: '',
    summary: '',
    body: '',
    isPinned: false,
    coverMediaId: null,
    coverMedia: null,
  };
}

function formFromAnnouncement(item: AnnouncementView): AnnouncementFormState {
  return {
    title: item.title,
    slug: item.slug,
    slugTouched: true,
    announcementType: item.announcementType,
    eventStartLocal: toDatetimeLocalValue(item.eventStartAt),
    summary: item.summary,
    body: item.body,
    isPinned: item.isPinned,
    coverMediaId: item.coverMediaId,
    coverMedia: item.coverMedia,
  };
}

export function AnnouncementsAdminPage() {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('content:write');
  const canPublish = hasPermission('content:publish');
  const canDelete = hasPermission('content:delete');

  const [filters, setFilters] =
    React.useState<AnnouncementFilterParams>(INITIAL_FILTERS);
  const [searchDraft, setSearchDraft] = React.useState('');
  const [items, setItems] = React.useState<AnnouncementView[]>([]);
  const [meta, setMeta] = React.useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [editingItem, setEditingItem] = React.useState<AnnouncementView | null>(
    null,
  );
  const [form, setForm] = React.useState<AnnouncementFormState>(
    emptyAnnouncementForm,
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

  const loadAnnouncements = React.useCallback(
    async (activeFilters: AnnouncementFilterParams) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchAdminAnnouncements(activeFilters);
        setItems(res.data);
        if (res.meta) setMeta(res.meta);
      } catch (err) {
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load announcements.',
        );
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  React.useEffect(() => {
    void loadAnnouncements(filters);
  }, [filters, loadAnnouncements]);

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
    setEditingItem(null);
    setForm(emptyAnnouncementForm());
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(item: AnnouncementView) {
    setEditingItem(item);
    setForm(formFromAnnouncement(item));
    setFormError(null);
    setModalOpen(true);
  }

  function validateForm(): boolean {
    if (form.title.trim().length < 2) {
      setFormError('Title must be at least 2 characters long.');
      return false;
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(form.slug.trim().toLowerCase())) {
      setFormError(
        'Slug must contain only lowercase letters, numbers, and single hyphens.',
      );
      return false;
    }
    if (form.summary.trim().length < 5) {
      setFormError('Summary must be at least 5 characters long.');
      return false;
    }
    if (form.body.trim().length < 10) {
      setFormError('Body content must be at least 10 characters long.');
      return false;
    }
    return true;
  }

  async function handleFormSubmit(publishAfterSave: boolean) {
    if (!canWrite) return;
    if (!validateForm()) return;

    setSubmittingMode(publishAfterSave ? 'publish' : 'save');
    setFormError(null);
    setError(null);
    setNotice(null);

    try {
      const eventStartAt = form.eventStartLocal
        ? new Date(form.eventStartLocal).toISOString()
        : null;

      const payload = {
        slug: form.slug.trim().toLowerCase(),
        title: form.title.trim(),
        summary: form.summary.trim(),
        body: form.body.trim(),
        announcementType: form.announcementType,
        eventStartAt,
        coverMediaId: form.coverMediaId,
        isPinned: form.isPinned,
      };

      const saved = editingItem
        ? await updateAdminAnnouncement(editingItem.id, payload)
        : await createAdminAnnouncement(payload);

      if (publishAfterSave && canPublish) {
        await publishAdminAnnouncement(saved.id);
        setNotice(`Saved and published "${saved.title}".`);
      } else {
        setNotice(
          editingItem
            ? `Updated announcement "${saved.title}".`
            : `Created draft announcement "${saved.title}".`,
        );
      }

      setModalOpen(false);
      await loadAnnouncements(filters);
    } catch (err) {
      setFormError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to save announcement.',
      );
    } finally {
      setSubmittingMode(null);
    }
  }

  async function handleTogglePin(item: AnnouncementView) {
    if (!canWrite) return;
    setBusyId(item.id);
    setError(null);
    try {
      const updated = await updateAdminAnnouncement(item.id, {
        isPinned: !item.isPinned,
      });
      setItems((prev) =>
        prev.map((row) => (row.id === updated.id ? updated : row)),
      );
      setNotice(
        updated.isPinned
          ? `Pinned "${updated.title}" to the top.`
          : `Unpinned "${updated.title}".`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to update pinned state.',
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handlePublishAction(
    item: AnnouncementView,
    action: 'publish' | 'unpublish',
  ) {
    if (!canPublish) return;
    setBusyId(item.id);
    setError(null);
    setNotice(null);
    try {
      const updated =
        action === 'publish'
          ? await publishAdminAnnouncement(item.id)
          : await unpublishAdminAnnouncement(item.id);
      setItems((prev) =>
        prev.map((row) => (row.id === updated.id ? updated : row)),
      );
      setNotice(
        action === 'publish'
          ? `"${updated.title}" is now published.`
          : `"${updated.title}" has been unpublished.`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : `Unable to ${action} announcement.`,
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handlePreview(item: AnnouncementView) {
    setBusyId(item.id);
    setError(null);
    try {
      const tokenRes = await createPreviewToken('announcement', item.slug);
      window.open(tokenRes.previewUrl, '_blank', 'noopener,noreferrer');
      setNotice(`Opened preview for "/${item.slug}" in a new tab.`);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to open announcement preview.',
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(item: AnnouncementView) {
    if (!canDelete) return;
    setBusyId(item.id);
    setError(null);
    setNotice(null);
    try {
      await deleteAdminAnnouncement(item.id);
      setConfirmDeleteId(null);
      setNotice(`Removed announcement "${item.title}".`);
      await loadAnnouncements(filters);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to delete announcement.',
      );
    } finally {
      setBusyId(null);
    }
  }

  function handleSearchSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilters((prev) => ({ ...prev, search: searchDraft.trim(), page: 1 }));
  }

  function handleMediaSelected(asset: MediaAssetView) {
    setForm((prev) => ({
      ...prev,
      coverMediaId: asset.id,
      coverMedia: {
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold text-[#1A2423]">
            Announcements, Events &amp; Notices
          </h2>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Publish foundation notices, awareness camps, and upcoming events.
            Pinned notices appear first on the public site.
          </p>
        </div>

        {canWrite ? (
          <Button type="button" onClick={openCreateModal}>
            <Plus className="h-4 w-4" />
            New Announcement
          </Button>
        ) : null}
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
                  placeholder="Search title or summary..."
                  className="pl-9"
                  aria-label="Search announcements"
                />
              </div>
              <Button type="submit" variant="outline">
                Search
              </Button>
            </form>

            <div className="md:col-span-2">
              <select
                value={filters.announcementType ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    announcementType: e.target.value as AnnouncementType | '',
                    page: 1,
                  }))
                }
                aria-label="Filter by announcement type"
                className={SELECT_CLASSES}
              >
                <option value="">All Types</option>
                {ANNOUNCEMENT_TYPE_OPTIONS.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <select
                value={filters.status ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    status: e.target.value as ContentStatus | '',
                    page: 1,
                  }))
                }
                aria-label="Filter by status"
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

            <div className="md:col-span-2">
              <select
                value={filters.isPinned ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    isPinned: e.target.value as '' | 'true' | 'false',
                    page: 1,
                  }))
                }
                aria-label="Filter by pinned status"
                className={SELECT_CLASSES}
              >
                <option value="">All Pin States</option>
                <option value="true">Pinned Only</option>
                <option value="false">Unpinned Only</option>
              </select>
            </div>

            <div className="flex justify-end md:col-span-1">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Reset filters"
                onClick={() => {
                  setSearchDraft('');
                  setFilters(INITIAL_FILTERS);
                }}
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
            Loading announcements...
          </CardContent>
        </Card>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-[#4A5D5B]">
            No announcements matched your filters.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="space-y-3">
            {items.map((item) => {
              const isBusy = busyId === item.id;
              const typeLabel =
                ANNOUNCEMENT_TYPE_OPTIONS.find(
                  (t) => t.value === item.announcementType,
                )?.label ?? item.announcementType;

              return (
                <Card key={item.id}>
                  <CardContent className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
                    <div className="flex items-start gap-3">
                      {item.coverMedia ? (
                        <img
                          src={item.coverMedia.publicUrl}
                          alt={item.coverMedia.altText}
                          className="h-14 w-20 shrink-0 rounded border border-[#D8E3E1] object-cover"
                        />
                      ) : null}
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-[#1A2423]">
                            {item.title}
                          </h3>
                          <Badge variant="brand">{typeLabel}</Badge>
                          <ContentStatusBadge status={item.status} />
                          {item.isPinned ? (
                            <Badge variant="warning">
                              <Pin className="h-3 w-3" />
                              Pinned
                            </Badge>
                          ) : null}
                        </div>
                        <p className="text-xs text-[#4A5D5B]">{item.summary}</p>
                        <p className="text-[11px] text-[#7A8C89]">
                          /{item.slug}
                          {item.eventStartAt
                            ? ` · Event: ${formatAdminTimestamp(item.eventStartAt)}`
                            : ''}
                          {` · Updated ${formatAdminTimestamp(item.updatedAt)}`}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => void handlePreview(item)}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Preview
                      </Button>

                      {canWrite ? (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => void handleTogglePin(item)}
                          >
                            {item.isPinned ? (
                              <>
                                <PinOff className="h-3.5 w-3.5" />
                                Unpin
                              </>
                            ) : (
                              <>
                                <Pin className="h-3.5 w-3.5" />
                                Pin
                              </>
                            )}
                          </Button>

                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => openEditModal(item)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </Button>
                        </>
                      ) : null}

                      {canPublish && item.status !== 'PUBLISHED' ? (
                        <Button
                          type="button"
                          size="sm"
                          disabled={isBusy}
                          onClick={() =>
                            void handlePublishAction(item, 'publish')
                          }
                        >
                          <Globe className="h-3.5 w-3.5" />
                          Publish
                        </Button>
                      ) : null}

                      {canPublish && item.status === 'PUBLISHED' ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() =>
                            void handlePublishAction(item, 'unpublish')
                          }
                        >
                          Unpublish
                        </Button>
                      ) : null}

                      {canDelete ? (
                        confirmDeleteId === item.id ? (
                          <div className="flex items-center gap-1">
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => void handleDelete(item)}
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
                            aria-label={`Delete ${item.title}`}
                            onClick={() => setConfirmDeleteId(item.id)}
                          >
                            <Trash2 className="h-4 w-4 text-[#991B1B]" />
                          </Button>
                        )
                      ) : null}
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

      {/* Modal */}
      {modalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2423]/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ann-modal-title"
        >
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-[#D8E3E1] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E6ECEA] px-5 py-4">
              <h3
                id="ann-modal-title"
                className="text-base font-semibold text-[#1A2423]"
              >
                {editingItem
                  ? `Edit Announcement: ${editingItem.title}`
                  : 'Create Announcement'}
              </h3>
              <button
                type="button"
                onClick={() =>
                  submittingMode === null ? setModalOpen(false) : undefined
                }
                aria-label="Close announcement modal"
                className="rounded-md p-1.5 text-[#4A5D5B] hover:bg-[#EEF4F3] hover:text-[#1A2423]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {formError ? <Alert variant="destructive">{formError}</Alert> : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="ann-title">Title *</Label>
                  <Input
                    id="ann-title"
                    value={form.title}
                    onChange={(e) => {
                      const nextTitle = e.target.value;
                      setForm((prev) => ({
                        ...prev,
                        title: nextTitle,
                        slug:
                          !prev.slugTouched && !editingItem
                            ? slugifyValue(nextTitle)
                            : prev.slug,
                      }));
                    }}
                    maxLength={200}
                    placeholder="e.g., Community Awareness Camp in Bolpur"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="ann-slug">URL Slug *</Label>
                  <Input
                    id="ann-slug"
                    value={form.slug}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        slug: e.target.value,
                        slugTouched: true,
                      }))
                    }
                    maxLength={140}
                    placeholder="bolpur-awareness-camp"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="ann-type">Announcement Type *</Label>
                  <select
                    id="ann-type"
                    value={form.announcementType}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        announcementType: e.target.value as AnnouncementType,
                      }))
                    }
                    className={SELECT_CLASSES}
                  >
                    {ANNOUNCEMENT_TYPE_OPTIONS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ann-date">Event Start Date &amp; Time</Label>
                  <Input
                    id="ann-date"
                    type="datetime-local"
                    value={form.eventStartLocal}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        eventStartLocal: e.target.value,
                      }))
                    }
                  />
                </div>

                <div className="flex items-end pb-2">
                  <label className="flex cursor-pointer items-center gap-2 text-sm text-[#1A2423]">
                    <input
                      type="checkbox"
                      checked={form.isPinned}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          isPinned: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B] focus:ring-[#1E5F5B]"
                    />
                    <span className="font-medium">
                      Pin announcement to top
                    </span>
                  </label>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ann-summary">Short Summary *</Label>
                <textarea
                  id="ann-summary"
                  rows={2}
                  value={form.summary}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, summary: e.target.value }))
                  }
                  maxLength={1000}
                  placeholder="Concise summary for cards and announcements feed"
                  className={TEXTAREA_CLASSES}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ann-body">
                  Full Announcement Body (Plain text or safe HTML) *
                </Label>
                <textarea
                  id="ann-body"
                  rows={6}
                  value={form.body}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, body: e.target.value }))
                  }
                  maxLength={30000}
                  placeholder="<p>Detailed schedule, venue, and programme details...</p>"
                  className={TEXTAREA_CLASSES}
                />
                <p className="text-xs text-[#7A8C89]">
                  HTML markup is automatically sanitized on save.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label>Cover Image (Optional)</Label>
                <div className="flex items-center gap-3 rounded-md border border-[#D8E3E1] bg-[#F8FAF9] p-3">
                  {form.coverMedia ? (
                    <img
                      src={form.coverMedia.publicUrl}
                      alt={form.coverMedia.altText}
                      className="h-12 w-16 shrink-0 rounded border border-[#D8E3E1] object-cover"
                    />
                  ) : null}
                  <div className="min-w-0 flex-1 text-xs text-[#4A5D5B]">
                    {form.coverMedia
                      ? form.coverMedia.altText
                      : 'No cover image selected'}
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setPickerOpen(true)}
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      {form.coverMedia ? 'Change' : 'Choose'}
                    </Button>
                    {form.coverMedia ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            coverMediaId: null,
                            coverMedia: null,
                          }))
                        }
                      >
                        Remove
                      </Button>
                    ) : null}
                  </div>
                </div>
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
                  : editingItem
                    ? 'Save Changes'
                    : 'Save as Draft'}
              </Button>
              {canPublish ? (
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
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      <MediaPickerModal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={handleMediaSelected}
        selectedMediaId={form.coverMediaId}
        defaultCategory="announcements"
        title="Select Announcement Cover Image"
      />
    </div>
  );
}
