import * as React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Globe,
  ImagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { ContentStatusBadge } from '@/components/cms/ContentStatusBadge';
import { SuggestedSelectField } from '@/components/cms/SuggestedSelectField';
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
  createAdminService,
  deleteAdminService,
  fetchAdminServices,
  publishAdminService,
  unpublishAdminService,
  updateAdminService,
} from '@/lib/api-client';
import {
  CONTENT_STATUS_OPTIONS,
  formatAdminTimestamp,
  SERVICE_CATEGORY_SUGGESTIONS,
  slugifyValue,
  type ActiveMediaRefView,
  type ContentStatus,
  type ServiceFilterParams,
  type ServiceView,
} from '@/types/cms';
import type { MediaAssetView } from '@/types/media';

const SELECT_CLASSES =
  'h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const TEXTAREA_CLASSES =
  'w-full rounded-md border border-[#D8E3E1] bg-white px-3 py-2 text-sm text-[#1A2423] placeholder:text-[#7A8C89] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const INITIAL_FILTERS: ServiceFilterParams = {
  page: 1,
  limit: 20,
  search: '',
  status: '',
  category: '',
  isClinical: '',
};

interface ServiceFormState {
  title: string;
  slug: string;
  slugTouched: boolean;
  category: string;
  shortSummary: string;
  description: string;
  displayOrder: string;
  isClinical: boolean;
  clinicalReviewed: boolean;
  coverMediaId: string | null;
  coverMedia: ActiveMediaRefView | null;
}

function emptyFormState(): ServiceFormState {
  return {
    title: '',
    slug: '',
    slugTouched: false,
    category: 'Rehabilitation',
    shortSummary: '',
    description: '',
    displayOrder: '0',
    isClinical: false,
    clinicalReviewed: false,
    coverMediaId: null,
    coverMedia: null,
  };
}

function formStateFromService(service: ServiceView): ServiceFormState {
  return {
    title: service.title,
    slug: service.slug,
    slugTouched: true,
    category: service.category,
    shortSummary: service.shortSummary,
    description: service.description,
    displayOrder: String(service.displayOrder),
    isClinical: service.isClinical,
    clinicalReviewed: service.clinicalReviewed,
    coverMediaId: service.coverMediaId,
    coverMedia: service.coverMedia,
  };
}

export function ServicesAdminPage() {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('content:write');
  const canPublish = hasPermission('content:publish');
  const canDelete = hasPermission('content:delete');

  const [filters, setFilters] =
    React.useState<ServiceFilterParams>(INITIAL_FILTERS);
  const [searchDraft, setSearchDraft] = React.useState('');
  const [services, setServices] = React.useState<ServiceView[]>([]);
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
  const [editingService, setEditingService] =
    React.useState<ServiceView | null>(null);
  const [form, setForm] = React.useState<ServiceFormState>(emptyFormState);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submittingMode, setSubmittingMode] = React.useState<
    'save' | 'publish' | null
  >(null);
  const [pickerOpen, setPickerOpen] = React.useState(false);

  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(
    null,
  );

  const loadServices = React.useCallback(
    async (activeFilters: ServiceFilterParams) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchAdminServices(activeFilters);
        setServices(res.data);
        if (res.meta) setMeta(res.meta);
      } catch (err) {
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load services.',
        );
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  React.useEffect(() => {
    void loadServices(filters);
  }, [filters, loadServices]);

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

  const existingCategories = React.useMemo(
    () => services.map((service) => service.category),
    [services],
  );

  function openCreateModal() {
    setEditingService(null);
    setForm(emptyFormState());
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(service: ServiceView) {
    setEditingService(service);
    setForm(formStateFromService(service));
    setFormError(null);
    setModalOpen(true);
  }

  function validateForm(): number | null {
    if (form.title.trim().length < 2) {
      setFormError('Service title must be at least 2 characters long.');
      return null;
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(form.slug.trim().toLowerCase())) {
      setFormError(
        'Slug must contain only lowercase letters, numbers, and single hyphens.',
      );
      return null;
    }
    if (form.category.trim().length < 2) {
      setFormError('Category must be at least 2 characters long.');
      return null;
    }
    if (form.shortSummary.trim().length < 5) {
      setFormError('Short summary must be at least 5 characters long.');
      return null;
    }
    if (form.description.trim().length < 10) {
      setFormError('Full description must be at least 10 characters long.');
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
    if (publishAfterSave && form.isClinical && !form.clinicalReviewed) {
      setFormError(
        'Clinical review must be confirmed before publishing a clinical service.',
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
        slug: form.slug.trim().toLowerCase(),
        title: form.title.trim(),
        shortSummary: form.shortSummary.trim(),
        description: form.description.trim(),
        category: form.category.trim(),
        isClinical: form.isClinical,
        clinicalReviewed: form.clinicalReviewed,
        coverMediaId: form.coverMediaId,
        displayOrder: parsedOrder,
      };

      const saved = editingService
        ? await updateAdminService(editingService.id, payload)
        : await createAdminService(payload);

      if (publishAfterSave && canPublish) {
        await publishAdminService(saved.id);
        setNotice(`"${saved.title}" was saved and published.`);
      } else {
        setNotice(
          editingService
            ? `Updated service "${saved.title}".`
            : `Created draft service "${saved.title}".`,
        );
      }

      setModalOpen(false);
      await loadServices(filters);
    } catch (err) {
      setFormError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to save service.',
      );
    } finally {
      setSubmittingMode(null);
    }
  }

  async function handlePublishAction(
    service: ServiceView,
    action: 'publish' | 'unpublish',
  ) {
    if (!canPublish) return;
    setBusyId(service.id);
    setError(null);
    setNotice(null);
    try {
      const updated =
        action === 'publish'
          ? await publishAdminService(service.id)
          : await unpublishAdminService(service.id);
      setServices((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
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
          : `Unable to ${action} service.`,
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(service: ServiceView) {
    if (!canDelete) return;
    setBusyId(service.id);
    setError(null);
    setNotice(null);
    try {
      await deleteAdminService(service.id);
      setConfirmDeleteId(null);
      setNotice(`Removed service "${service.title}".`);
      await loadServices(filters);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to delete service.',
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

  const clinicalPublishBlocked = form.isClinical && !form.clinicalReviewed;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold text-[#1A2423]">
            Rehabilitation Services &amp; Programmes
          </h2>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Manage foundation programmes. Clinical services require explicit
            clinical review confirmation before publishing.
          </p>
        </div>

        {canWrite ? (
          <Button type="button" onClick={openCreateModal}>
            <Plus className="h-4 w-4" />
            New Service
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
                  placeholder="Search title, summary, or slug..."
                  className="pl-9"
                  aria-label="Search services"
                />
              </div>
              <Button type="submit" variant="outline">
                Search
              </Button>
            </form>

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
                value={filters.isClinical ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    isClinical: e.target.value as '' | 'true' | 'false',
                    page: 1,
                  }))
                }
                aria-label="Filter by clinical type"
                className={SELECT_CLASSES}
              >
                <option value="">All Types</option>
                <option value="true">Clinical Only</option>
                <option value="false">Non-Clinical</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <Input
                value={filters.category ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    category: e.target.value,
                    page: 1,
                  }))
                }
                placeholder="Category..."
                aria-label="Filter by category"
              />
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

      {/* Services list */}
      {loading ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-[#4A5D5B]">
            Loading services...
          </CardContent>
        </Card>
      ) : services.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-[#4A5D5B]">
            No services matched your current filters.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <Card className="hidden overflow-hidden md:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="border-b border-[#D8E3E1] bg-[#EEF4F3]/60 text-xs font-semibold uppercase tracking-wide text-[#4A5D5B]">
                  <tr>
                    <th className="px-4 py-3">Service</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Clinical Gate</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Order</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6ECEA] bg-white">
                  {services.map((service) => {
                    const needsReview =
                      service.isClinical && !service.clinicalReviewed;
                    const isBusy = busyId === service.id;

                    return (
                      <tr key={service.id} className="hover:bg-[#F8FAF9]">
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-3">
                            {service.coverMedia ? (
                              <img
                                src={service.coverMedia.publicUrl}
                                alt={service.coverMedia.altText}
                                className="h-11 w-14 shrink-0 rounded border border-[#D8E3E1] object-cover"
                              />
                            ) : (
                              <div className="flex h-11 w-14 shrink-0 items-center justify-center rounded border border-dashed border-[#D8E3E1] bg-[#F8FAF9] text-xs text-[#7A8C89]">
                                No img
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-[#1A2423]">
                                {service.title}
                              </p>
                              <p className="truncate text-xs text-[#4A5D5B]">
                                /{service.slug}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <Badge variant="brand">{service.category}</Badge>
                        </td>
                        <td className="px-4 py-3.5">
                          {service.isClinical ? (
                            needsReview ? (
                              <Badge variant="warning">
                                <AlertTriangle className="h-3 w-3" />
                                Review Required
                              </Badge>
                            ) : (
                              <Badge variant="success">
                                <CheckCircle2 className="h-3 w-3" />
                                Clinical Reviewed
                              </Badge>
                            )
                          ) : (
                            <span className="text-xs text-[#7A8C89]">
                              Non-clinical
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <ContentStatusBadge status={service.status} />
                        </td>
                        <td className="px-4 py-3.5 text-xs font-medium text-[#4A5D5B]">
                          {service.displayOrder}
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex items-center justify-end gap-1.5">
                            {canWrite ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => openEditModal(service)}
                                disabled={isBusy}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                Edit
                              </Button>
                            ) : null}

                            {canPublish && service.status !== 'PUBLISHED' ? (
                              <Button
                                type="button"
                                size="sm"
                                disabled={isBusy || needsReview}
                                title={
                                  needsReview
                                    ? 'Clinical review required before publishing'
                                    : 'Publish service'
                                }
                                onClick={() =>
                                  void handlePublishAction(service, 'publish')
                                }
                              >
                                <Globe className="h-3.5 w-3.5" />
                                Publish
                              </Button>
                            ) : null}

                            {canPublish && service.status === 'PUBLISHED' ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={isBusy}
                                onClick={() =>
                                  void handlePublishAction(service, 'unpublish')
                                }
                              >
                                Unpublish
                              </Button>
                            ) : null}

                            {canDelete ? (
                              confirmDeleteId === service.id ? (
                                <div className="flex items-center gap-1">
                                  <Button
                                    type="button"
                                    variant="destructive"
                                    size="sm"
                                    disabled={isBusy}
                                    onClick={() => void handleDelete(service)}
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
                                  aria-label={`Delete ${service.title}`}
                                  onClick={() => setConfirmDeleteId(service.id)}
                                >
                                  <Trash2 className="h-4 w-4 text-[#991B1B]" />
                                </Button>
                              )
                            ) : null}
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
            {services.map((service) => {
              const needsReview =
                service.isClinical && !service.clinicalReviewed;
              const isBusy = busyId === service.id;

              return (
                <Card key={service.id}>
                  <CardContent className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[#1A2423]">
                          {service.title}
                        </p>
                        <p className="text-xs text-[#4A5D5B]">
                          /{service.slug} · {service.category}
                        </p>
                      </div>
                      <ContentStatusBadge status={service.status} />
                    </div>
                    <p className="text-xs text-[#4A5D5B]">
                      {service.shortSummary}
                    </p>
                    {needsReview ? (
                      <Alert variant="warning">
                        Clinical review confirmation required before publishing.
                      </Alert>
                    ) : null}
                    <div className="flex flex-wrap gap-2">
                      {canWrite ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => openEditModal(service)}
                        >
                          Edit
                        </Button>
                      ) : null}
                      {canPublish && service.status !== 'PUBLISHED' ? (
                        <Button
                          type="button"
                          size="sm"
                          disabled={isBusy || needsReview}
                          onClick={() =>
                            void handlePublishAction(service, 'publish')
                          }
                        >
                          Publish
                        </Button>
                      ) : null}
                      {canPublish && service.status === 'PUBLISHED' ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() =>
                            void handlePublishAction(service, 'unpublish')
                          }
                        >
                          Unpublish
                        </Button>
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

      {/* Create / Edit modal */}
      {modalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2423]/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="service-modal-title"
        >
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-[#D8E3E1] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E6ECEA] px-5 py-4">
              <div>
                <h3
                  id="service-modal-title"
                  className="text-base font-semibold text-[#1A2423]"
                >
                  {editingService
                    ? `Edit Service: ${editingService.title}`
                    : 'Create New Rehabilitation Service'}
                </h3>
                {editingService ? (
                  <p className="text-xs text-[#4A5D5B]">
                    Updated {formatAdminTimestamp(editingService.updatedAt)}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() =>
                  submittingMode === null ? setModalOpen(false) : undefined
                }
                aria-label="Close service editor"
                className="rounded-md p-1.5 text-[#4A5D5B] hover:bg-[#EEF4F3] hover:text-[#1A2423]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {formError ? <Alert variant="destructive">{formError}</Alert> : null}

              {clinicalPublishBlocked ? (
                <Alert variant="warning">
                  <span>
                    <strong>Clinical Review Required:</strong> You checked{' '}
                    <em>Clinical / Medical Programme</em> without confirming{' '}
                    <em>Clinical Review Confirmed</em>. This service can be
                    saved as a draft, but publishing is blocked until clinical
                    review is confirmed.
                  </span>
                </Alert>
              ) : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="svc-title">Service Title *</Label>
                  <Input
                    id="svc-title"
                    value={form.title}
                    onChange={(e) => {
                      const nextTitle = e.target.value;
                      setForm((prev) => ({
                        ...prev,
                        title: nextTitle,
                        slug:
                          !prev.slugTouched && !editingService
                            ? slugifyValue(nextTitle)
                            : prev.slug,
                      }));
                    }}
                    maxLength={160}
                    placeholder="e.g., Family Counselling & Support Sessions"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="svc-slug">URL Slug *</Label>
                  <Input
                    id="svc-slug"
                    value={form.slug}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        slug: e.target.value,
                        slugTouched: true,
                      }))
                    }
                    maxLength={120}
                    placeholder="family-counselling-support"
                  />
                </div>

                <SuggestedSelectField
                  id="svc-category"
                  label="Category *"
                  value={form.category}
                  onChange={(nextCategory) =>
                    setForm((prev) => ({ ...prev, category: nextCategory }))
                  }
                  suggestions={SERVICE_CATEGORY_SUGGESTIONS}
                  existingValues={existingCategories}
                  customOptionLabel="Other / Custom category..."
                  customPlaceholder="Enter custom category (e.g., Detoxification)"
                  customAriaLabel="Custom category"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="svc-summary">Short Summary *</Label>
                <textarea
                  id="svc-summary"
                  rows={2}
                  value={form.shortSummary}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      shortSummary: e.target.value,
                    }))
                  }
                  maxLength={1000}
                  placeholder="Concise 1-2 sentence overview displayed on the services directory."
                  className={TEXTAREA_CLASSES}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="svc-desc">Full Description *</Label>
                <textarea
                  id="svc-desc"
                  rows={5}
                  value={form.description}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      description: e.target.value,
                    }))
                  }
                  maxLength={20000}
                  placeholder="Detailed description of how this programme supports individuals and families."
                  className={TEXTAREA_CLASSES}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="svc-order">Display Order</Label>
                  <Input
                    id="svc-order"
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

                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Cover Image</Label>
                  <div className="flex items-center gap-3 rounded-md border border-[#D8E3E1] bg-[#F8FAF9] p-2.5">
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

              <div className="space-y-2.5 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-4">
                <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[#1A2423]">
                  <input
                    type="checkbox"
                    checked={form.isClinical}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        isClinical: e.target.checked,
                      }))
                    }
                    className="mt-0.5 h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B] focus:ring-[#1E5F5B]"
                  />
                  <span>
                    <strong className="block">
                      Clinical / Medical Programme
                    </strong>
                    <span className="text-xs text-[#4A5D5B]">
                      Enable if this service involves clinical assessment,
                      medical supervision, or therapeutic interventions.
                    </span>
                  </span>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[#1A2423]">
                  <input
                    type="checkbox"
                    checked={form.clinicalReviewed}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        clinicalReviewed: e.target.checked,
                      }))
                    }
                    className="mt-0.5 h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B] focus:ring-[#1E5F5B]"
                  />
                  <span>
                    <strong className="block">
                      Clinical Review Confirmed
                    </strong>
                    <span className="text-xs text-[#4A5D5B]">
                      Confirm programme text has been reviewed by authorised
                      clinical staff before public release.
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
                  : editingService
                    ? 'Save Changes'
                    : 'Save as Draft'}
              </Button>
              {canPublish ? (
                <Button
                  type="button"
                  onClick={() => void handleFormSubmit(true)}
                  disabled={submittingMode !== null || clinicalPublishBlocked}
                  title={
                    clinicalPublishBlocked
                      ? 'Confirm clinical review before publishing'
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
        selectedMediaId={form.coverMediaId}
        defaultCategory="services"
        title="Select Cover Image for Service"
      />
    </div>
  );
}
