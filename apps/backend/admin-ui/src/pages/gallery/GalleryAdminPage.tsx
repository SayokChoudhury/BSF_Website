import * as React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Globe,
  ImagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Video,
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
  createAdminGalleryItem,
  deleteAdminGalleryItem,
  fetchAdminGallery,
  publishAdminGalleryItem,
  unpublishAdminGalleryItem,
  updateAdminGalleryItem,
} from '@/lib/api-client';
import {
  CONTENT_STATUS_OPTIONS,
  formatAdminTimestamp,
  GALLERY_CATEGORY_OPTIONS,
  type ActiveMediaRefView,
  type ContentStatus,
  type GalleryCategory,
  type GalleryFilterParams,
  type GalleryItemView,
  type GalleryMediaType,
} from '@/types/cms';
import type { MediaAssetView } from '@/types/media';

const SELECT_CLASSES =
  'h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const TEXTAREA_CLASSES =
  'w-full rounded-md border border-[#D8E3E1] bg-white px-3 py-2 text-sm text-[#1A2423] placeholder:text-[#7A8C89] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const INITIAL_FILTERS: GalleryFilterParams = {
  page: 1,
  limit: 12,
  status: '',
  category: '',
  consentVerified: '',
};

interface GalleryFormState {
  title: string;
  caption: string;
  category: GalleryCategory;
  mediaType: GalleryMediaType;
  mediaId: string | null;
  media: ActiveMediaRefView | null;
  externalVideoUrl: string;
  consentVerified: boolean;
  eventDate: string;
  displayOrder: string;
}

function emptyGalleryForm(): GalleryFormState {
  return {
    title: '',
    caption: '',
    category: 'ACTIVITIES',
    mediaType: 'IMAGE',
    mediaId: null,
    media: null,
    externalVideoUrl: '',
    consentVerified: false,
    eventDate: '',
    displayOrder: '0',
  };
}

function formFromGalleryItem(item: GalleryItemView): GalleryFormState {
  return {
    title: item.title,
    caption: item.caption ?? '',
    category: item.category,
    mediaType: item.mediaType,
    mediaId: item.mediaId,
    media: item.media,
    externalVideoUrl: item.externalVideoUrl ?? '',
    consentVerified: item.consentVerified,
    eventDate: item.eventDate ? item.eventDate.slice(0, 10) : '',
    displayOrder: String(item.displayOrder),
  };
}

export function GalleryAdminPage() {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('content:write');
  const canPublish = hasPermission('content:publish');
  const canDelete = hasPermission('content:delete');

  const [filters, setFilters] =
    React.useState<GalleryFilterParams>(INITIAL_FILTERS);
  const [items, setItems] = React.useState<GalleryItemView[]>([]);
  const [meta, setMeta] = React.useState({
    page: 1,
    limit: 12,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [editingItem, setEditingItem] = React.useState<GalleryItemView | null>(
    null,
  );
  const [form, setForm] = React.useState<GalleryFormState>(emptyGalleryForm);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submittingMode, setSubmittingMode] = React.useState<
    'save' | 'publish' | null
  >(null);
  const [pickerOpen, setPickerOpen] = React.useState(false);

  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(
    null,
  );

  const loadGallery = React.useCallback(
    async (activeFilters: GalleryFilterParams) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchAdminGallery(activeFilters);
        setItems(res.data);
        if (res.meta) setMeta(res.meta);
      } catch (err) {
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load gallery items.',
        );
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  React.useEffect(() => {
    void loadGallery(filters);
  }, [filters, loadGallery]);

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
    setForm(emptyGalleryForm());
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(item: GalleryItemView) {
    setEditingItem(item);
    setForm(formFromGalleryItem(item));
    setFormError(null);
    setModalOpen(true);
  }

  function validateForm(): number | null {
    if (form.title.trim().length < 2) {
      setFormError('Title must be at least 2 characters long.');
      return null;
    }
    if (form.mediaType === 'IMAGE' && !form.mediaId) {
      setFormError('Select an image from the Media Library.');
      return null;
    }
    if (
      form.mediaType === 'VIDEO_EMBED' &&
      !/^https?:\/\/.+/i.test(form.externalVideoUrl.trim())
    ) {
      setFormError('Provide a valid http(s) external video URL.');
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
    if (!canWrite) return;
    if (publishAfterSave && !form.consentVerified) {
      setFormError(
        'Informed consent verification is required before publishing any gallery item.',
      );
      return;
    }

    const parsedOrder = validateForm();
    if (parsedOrder === null) return;

    setSubmittingMode(publishAfterSave ? 'publish' : 'save');
    setFormError(null);
    setError(null);
    setNotice(null);

    try {
      const payload = {
        title: form.title.trim(),
        caption: form.caption.trim() ? form.caption.trim() : null,
        category: form.category,
        mediaType: form.mediaType,
        mediaId: form.mediaType === 'IMAGE' ? form.mediaId : null,
        externalVideoUrl:
          form.mediaType === 'VIDEO_EMBED'
            ? form.externalVideoUrl.trim()
            : null,
        consentVerified: form.consentVerified,
        eventDate: form.eventDate
          ? new Date(`${form.eventDate}T00:00:00.000Z`).toISOString()
          : null,
        displayOrder: parsedOrder,
      };

      const saved = editingItem
        ? await updateAdminGalleryItem(editingItem.id, payload)
        : await createAdminGalleryItem(payload);

      if (publishAfterSave && canPublish) {
        await publishAdminGalleryItem(saved.id);
        setNotice(`Saved and published gallery item "${saved.title}".`);
      } else {
        setNotice(
          editingItem
            ? `Updated gallery item "${saved.title}".`
            : `Created draft gallery item "${saved.title}".`,
        );
      }

      setModalOpen(false);
      await loadGallery(filters);
    } catch (err) {
      setFormError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to save gallery item.',
      );
    } finally {
      setSubmittingMode(null);
    }
  }

  async function handlePublishAction(
    item: GalleryItemView,
    action: 'publish' | 'unpublish',
  ) {
    if (!canPublish) return;
    if (action === 'publish' && !item.consentVerified) {
      setError(
        `Cannot publish "${item.title}": verify informed consent first.`,
      );
      return;
    }

    setBusyId(item.id);
    setError(null);
    setNotice(null);
    try {
      const updated =
        action === 'publish'
          ? await publishAdminGalleryItem(item.id)
          : await unpublishAdminGalleryItem(item.id);
      setItems((prev) =>
        prev.map((row) => (row.id === updated.id ? updated : row)),
      );
      setNotice(
        action === 'publish'
          ? `"${updated.title}" is now published in the public gallery.`
          : `"${updated.title}" has been unpublished.`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : `Unable to ${action} gallery item.`,
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(item: GalleryItemView) {
    if (!canDelete) return;
    setBusyId(item.id);
    setError(null);
    setNotice(null);
    try {
      await deleteAdminGalleryItem(item.id);
      setConfirmDeleteId(null);
      setNotice(`Removed gallery item "${item.title}".`);
      await loadGallery(filters);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to delete gallery item.',
      );
    } finally {
      setBusyId(null);
    }
  }

  function handleMediaSelected(asset: MediaAssetView) {
    setForm((prev) => ({
      ...prev,
      mediaId: asset.id,
      media: {
        id: asset.id,
        publicUrl: asset.publicUrl,
        altText: asset.altText,
        width: asset.width,
        height: asset.height,
        focusX: asset.focusX,
        focusY: asset.focusY,
        zoom: asset.zoom,
      },
      // Convenience: inherit verified consent if media asset already has it
      consentVerified: prev.consentVerified || asset.consentVerified,
    }));
    setPickerOpen(false);
  }

  const publishDisabledNoConsent = !form.consentVerified;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold text-[#1A2423]">
            Gallery &amp; Activities
          </h2>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Publish outreach photos and activity videos. Every item requires
            informed-consent verification before publication.
          </p>
        </div>

        {canWrite ? (
          <Button type="button" onClick={openCreateModal}>
            <Plus className="h-4 w-4" />
            Add Gallery Item
          </Button>
        ) : null}
      </div>

      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      {/* Filters */}
      <Card>
        <CardContent className="p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-10">
            <div className="md:col-span-3">
              <select
                value={filters.category ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    category: e.target.value as GalleryCategory | '',
                    page: 1,
                  }))
                }
                aria-label="Filter by category"
                className={SELECT_CLASSES}
              >
                <option value="">All Categories</option>
                {GALLERY_CATEGORY_OPTIONS.map((cat) => (
                  <option key={cat.value} value={cat.value}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </div>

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

            <div className="md:col-span-3">
              <select
                value={filters.consentVerified ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    consentVerified: e.target.value as '' | 'true' | 'false',
                    page: 1,
                  }))
                }
                aria-label="Filter by consent status"
                className={SELECT_CLASSES}
              >
                <option value="">All Consent States</option>
                <option value="true">Consent Verified</option>
                <option value="false">Pending Consent Verification</option>
              </select>
            </div>

            <div className="flex justify-end md:col-span-1">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Reset filters"
                onClick={() => setFilters(INITIAL_FILTERS)}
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
            Loading gallery items...
          </CardContent>
        </Card>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-[#4A5D5B]">
            No gallery items matched your filters.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((item) => {
              const isBusy = busyId === item.id;
              const publishBlocked = !item.consentVerified;

              return (
                <Card key={item.id} className="flex flex-col overflow-hidden">
                  <div className="relative aspect-[16/10] bg-[#EEF4F3]">
                    {item.mediaType === 'IMAGE' && item.media ? (
                      <img
                        src={item.media.publicUrl}
                        alt={item.media.altText}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full flex-col items-center justify-center gap-1.5 p-4 text-center text-xs text-[#4A5D5B]">
                        <Video className="h-7 w-7 text-[#1E5F5B]" />
                        <span className="font-medium text-[#1A2423]">
                          External Video Embed
                        </span>
                        {item.externalVideoUrl ? (
                          <span className="line-clamp-1 max-w-full text-[11px]">
                            {item.externalVideoUrl}
                          </span>
                        ) : null}
                      </div>
                    )}
                    <div className="absolute right-2.5 top-2.5 flex gap-1.5">
                      <ContentStatusBadge status={item.status} />
                    </div>
                  </div>

                  <CardContent className="flex flex-1 flex-col justify-between space-y-3 p-4">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Badge variant="brand">
                          {GALLERY_CATEGORY_OPTIONS.find(
                            (c) => c.value === item.category,
                          )?.label ?? item.category}
                        </Badge>
                        <span className="text-xs text-[#7A8C89]">
                          Order #{item.displayOrder}
                        </span>
                      </div>

                      <h3 className="text-sm font-semibold text-[#1A2423]">
                        {item.title}
                      </h3>
                      {item.caption ? (
                        <p className="line-clamp-2 text-xs text-[#4A5D5B]">
                          {item.caption}
                        </p>
                      ) : null}

                      <div className="pt-1">
                        {item.consentVerified ? (
                          <Badge variant="success">
                            <ShieldCheck className="h-3 w-3" />
                            Consent Verified
                          </Badge>
                        ) : (
                          <Badge variant="warning">
                            <ShieldAlert className="h-3 w-3" />
                            Consent Required to Publish
                          </Badge>
                        )}
                      </div>
                    </div>

                    <div className="space-y-2 border-t border-[#E6ECEA] pt-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {canWrite ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => openEditModal(item)}
                            disabled={isBusy}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </Button>
                        ) : null}

                        {canPublish && item.status !== 'PUBLISHED' ? (
                          <Button
                            type="button"
                            size="sm"
                            disabled={isBusy || publishBlocked}
                            title={
                              publishBlocked
                                ? 'Tick consent verified before publishing'
                                : 'Publish gallery item'
                            }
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
                            <div className="ml-auto flex items-center gap-1">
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
                              className="ml-auto"
                              aria-label={`Delete ${item.title}`}
                              onClick={() => setConfirmDeleteId(item.id)}
                            >
                              <Trash2 className="h-4 w-4 text-[#991B1B]" />
                            </Button>
                          )
                        ) : null}
                      </div>

                      {publishBlocked &&
                      canPublish &&
                      item.status !== 'PUBLISHED' ? (
                        <p className="text-[11px] text-[#92400E]">
                          Publish disabled: verify informed consent before
                          publishing.
                        </p>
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
          aria-labelledby="gallery-modal-title"
        >
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-[#D8E3E1] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E6ECEA] px-5 py-4">
              <div>
                <h3
                  id="gallery-modal-title"
                  className="text-base font-semibold text-[#1A2423]"
                >
                  {editingItem
                    ? `Edit Gallery Item: ${editingItem.title}`
                    : 'Add Gallery Item'}
                </h3>
                {editingItem ? (
                  <p className="text-xs text-[#4A5D5B]">
                    Updated {formatAdminTimestamp(editingItem.updatedAt)}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() =>
                  submittingMode === null ? setModalOpen(false) : undefined
                }
                aria-label="Close gallery editor"
                className="rounded-md p-1.5 text-[#4A5D5B] hover:bg-[#EEF4F3] hover:text-[#1A2423]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {formError ? <Alert variant="destructive">{formError}</Alert> : null}

              {publishDisabledNoConsent ? (
                <Alert variant="warning">
                  <span>
                    <strong>Publish Disabled Pending Consent:</strong> Gallery
                    items require informed-consent verification before appearing
                    on the public website. Tick{' '}
                    <em>Informed Consent Verified</em> below to enable
                    publishing.
                  </span>
                </Alert>
              ) : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="gal-title">Title *</Label>
                  <Input
                    id="gal-title"
                    value={form.title}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, title: e.target.value }))
                    }
                    maxLength={160}
                    placeholder="e.g., Community Awareness Programme at Bolpur"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="gal-cat">Category *</Label>
                  <select
                    id="gal-cat"
                    value={form.category}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        category: e.target.value as GalleryCategory,
                      }))
                    }
                    className={SELECT_CLASSES}
                  >
                    {GALLERY_CATEGORY_OPTIONS.map((cat) => (
                      <option key={cat.value} value={cat.value}>
                        {cat.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="gal-type">Media Type *</Label>
                  <select
                    id="gal-type"
                    value={form.mediaType}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        mediaType: e.target.value as GalleryMediaType,
                      }))
                    }
                    className={SELECT_CLASSES}
                  >
                    <option value="IMAGE">Image from Media Library</option>
                    <option value="VIDEO_EMBED">External Video URL</option>
                  </select>
                </div>
              </div>

              {form.mediaType === 'IMAGE' ? (
                <div className="space-y-1.5">
                  <Label>Selected Image *</Label>
                  <div className="flex items-center gap-3 rounded-md border border-[#D8E3E1] bg-[#F8FAF9] p-3">
                    {form.media ? (
                      <img
                        src={form.media.publicUrl}
                        alt={form.media.altText}
                        className="h-14 w-20 shrink-0 rounded border border-[#D8E3E1] object-cover"
                      />
                    ) : null}
                    <div className="min-w-0 flex-1 text-xs text-[#4A5D5B]">
                      {form.media
                        ? form.media.altText
                        : 'Choose an uploaded image from the Media Library'}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setPickerOpen(true)}
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      {form.media ? 'Change Image' : 'Select Image'}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="gal-video-url">External Video URL *</Label>
                  <Input
                    id="gal-video-url"
                    type="url"
                    value={form.externalVideoUrl}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        externalVideoUrl: e.target.value,
                      }))
                    }
                    maxLength={500}
                    placeholder="https://www.youtube.com/watch?v=..."
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="gal-caption">Caption</Label>
                <textarea
                  id="gal-caption"
                  rows={3}
                  value={form.caption}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, caption: e.target.value }))
                  }
                  maxLength={2000}
                  placeholder="Optional descriptive caption shown beneath the photo/video"
                  className={TEXTAREA_CLASSES}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="gal-date">Event Date</Label>
                  <Input
                    id="gal-date"
                    type="date"
                    value={form.eventDate}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        eventDate: e.target.value,
                      }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="gal-order">Display Order</Label>
                  <Input
                    id="gal-order"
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
                    checked={form.consentVerified}
                    disabled={editingItem?.status === 'PUBLISHED'}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        consentVerified: e.target.checked,
                      }))
                    }
                    className="mt-0.5 h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B] focus:ring-[#1E5F5B]"
                  />
                  <span>
                    <strong className="block">
                      Informed Consent Verified
                    </strong>
                    <span className="text-xs text-[#4A5D5B]">
                      Confirm all identifiable participants gave informed
                      consent for public foundation display.{' '}
                      {editingItem?.status === 'PUBLISHED'
                        ? '(Unpublish first to revoke verification.)'
                        : ''}
                    </span>
                  </span>
                </label>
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
                  disabled={submittingMode !== null || publishDisabledNoConsent}
                  title={
                    publishDisabledNoConsent
                      ? 'Informed consent verification required before publishing'
                      : 'Save and publish immediately'
                  }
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
        selectedMediaId={form.mediaId}
        defaultCategory="gallery"
        title="Select Gallery Image"
      />
    </div>
  );
}
