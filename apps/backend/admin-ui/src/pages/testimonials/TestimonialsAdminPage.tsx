import * as React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Globe,
  MessageSquareQuote,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { ContentStatusBadge } from '@/components/cms/ContentStatusBadge';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/context/auth-context';
import {
  ApiClientError,
  createAdminTestimonial,
  deleteAdminTestimonial,
  fetchAdminTestimonials,
  publishAdminTestimonial,
  unpublishAdminTestimonial,
  updateAdminTestimonial,
} from '@/lib/api-client';
import {
  CONTENT_STATUS_OPTIONS,
  formatAdminTimestamp,
  type AdminTestimonialView,
  type ContentStatus,
  type TestimonialFilterParams,
} from '@/types/cms';

const SELECT_CLASSES =
  'h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const TEXTAREA_CLASSES =
  'w-full rounded-md border border-[#D8E3E1] bg-white px-3 py-2 text-sm text-[#1A2423] placeholder:text-[#7A8C89] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const INITIAL_FILTERS: TestimonialFilterParams = {
  page: 1,
  limit: 20,
  status: '',
  consentDocumented: '',
};

interface TestimonialFormState {
  authorDisplayName: string;
  relationLabel: string;
  quote: string;
  consentDocumented: boolean;
  consentReference: string;
  displayOrder: string;
}

function emptyTestimonialForm(): TestimonialFormState {
  return {
    authorDisplayName: '',
    relationLabel: '',
    quote: '',
    consentDocumented: false,
    consentReference: '',
    displayOrder: '0',
  };
}

function formFromTestimonial(
  item: AdminTestimonialView,
): TestimonialFormState {
  return {
    authorDisplayName: item.authorDisplayName,
    relationLabel: item.relationLabel ?? '',
    quote: item.quote,
    consentDocumented: item.consentDocumented,
    consentReference: item.consentReference ?? '',
    displayOrder: String(item.displayOrder),
  };
}

export function TestimonialsAdminPage() {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('content:write');
  const canPublish = hasPermission('content:publish');
  const canDelete = hasPermission('content:delete');

  const [filters, setFilters] =
    React.useState<TestimonialFilterParams>(INITIAL_FILTERS);
  const [items, setItems] = React.useState<AdminTestimonialView[]>([]);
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
  const [editingItem, setEditingItem] =
    React.useState<AdminTestimonialView | null>(null);
  const [form, setForm] =
    React.useState<TestimonialFormState>(emptyTestimonialForm);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submittingMode, setSubmittingMode] = React.useState<
    'save' | 'publish' | null
  >(null);

  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(
    null,
  );

  const loadTestimonials = React.useCallback(
    async (activeFilters: TestimonialFilterParams) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchAdminTestimonials(activeFilters);
        setItems(res.data);
        if (res.meta) setMeta(res.meta);
      } catch (err) {
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load testimonials.',
        );
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  React.useEffect(() => {
    void loadTestimonials(filters);
  }, [filters, loadTestimonials]);

  React.useEffect(() => {
    if (!modalOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && submittingMode === null) {
        setModalOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, submittingMode]);

  function openCreateModal() {
    setEditingItem(null);
    setForm(emptyTestimonialForm());
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(item: AdminTestimonialView) {
    setEditingItem(item);
    setForm(formFromTestimonial(item));
    setFormError(null);
    setModalOpen(true);
  }

  function validateForm(): number | null {
    if (form.authorDisplayName.trim().length < 2) {
      setFormError('Author display name must be at least 2 characters long.');
      return null;
    }
    if (form.quote.trim().length < 10) {
      setFormError('Testimonial quote must be at least 10 characters long.');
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
    if (publishAfterSave && !form.consentDocumented) {
      setFormError(
        'Documented written consent must be ticked before publishing a testimonial.',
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
        authorDisplayName: form.authorDisplayName.trim(),
        relationLabel: form.relationLabel.trim()
          ? form.relationLabel.trim()
          : null,
        quote: form.quote.trim(),
        consentDocumented: form.consentDocumented,
        consentReference: form.consentReference.trim()
          ? form.consentReference.trim()
          : null,
        displayOrder: parsedOrder,
      };

      const saved = editingItem
        ? await updateAdminTestimonial(editingItem.id, payload)
        : await createAdminTestimonial(payload);

      if (publishAfterSave && canPublish) {
        await publishAdminTestimonial(saved.id);
        setNotice(
          `Saved and published testimonial from "${saved.authorDisplayName}".`,
        );
      } else {
        setNotice(
          editingItem
            ? `Updated testimonial from "${saved.authorDisplayName}".`
            : `Saved draft testimonial from "${saved.authorDisplayName}".`,
        );
      }

      setModalOpen(false);
      await loadTestimonials(filters);
    } catch (err) {
      setFormError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to save testimonial.',
      );
    } finally {
      setSubmittingMode(null);
    }
  }

  async function handlePublishAction(
    item: AdminTestimonialView,
    action: 'publish' | 'unpublish',
  ) {
    if (!canPublish) return;
    if (action === 'publish' && !item.consentDocumented) {
      setError(
        `Cannot publish testimonial from "${item.authorDisplayName}" without documented consent.`,
      );
      return;
    }

    setBusyId(item.id);
    setError(null);
    setNotice(null);
    try {
      const updated =
        action === 'publish'
          ? await publishAdminTestimonial(item.id)
          : await unpublishAdminTestimonial(item.id);
      setItems((prev) =>
        prev.map((row) => (row.id === updated.id ? updated : row)),
      );
      setNotice(
        action === 'publish'
          ? `Published testimonial from "${updated.authorDisplayName}".`
          : `Unpublished testimonial from "${updated.authorDisplayName}".`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : `Unable to ${action} testimonial.`,
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(item: AdminTestimonialView) {
    if (!canDelete) return;
    setBusyId(item.id);
    setError(null);
    setNotice(null);
    try {
      await deleteAdminTestimonial(item.id);
      setConfirmDeleteId(null);
      setNotice(`Removed testimonial from "${item.authorDisplayName}".`);
      await loadTestimonials(filters);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to delete testimonial.',
      );
    } finally {
      setBusyId(null);
    }
  }

  const publishBlockedNoConsent = !form.consentDocumented;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold text-[#1A2423]">
            Testimonials &amp; Family Feedback
          </h2>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Share anonymized family and community reflections. Testimonials
            cannot be published unless written consent is documented.
          </p>
        </div>

        {canWrite ? (
          <Button type="button" onClick={openCreateModal}>
            <Plus className="h-4 w-4" />
            Add Testimonial
          </Button>
        ) : null}
      </div>

      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      {/* Filters */}
      <Card>
        <CardContent className="p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-7">
            <div className="sm:col-span-3">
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

            <div className="sm:col-span-3">
              <select
                value={filters.consentDocumented ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    consentDocumented: e.target.value as '' | 'true' | 'false',
                    page: 1,
                  }))
                }
                aria-label="Filter by consent documentation"
                className={SELECT_CLASSES}
              >
                <option value="">All Consent States</option>
                <option value="true">Consent Documented</option>
                <option value="false">Pending Consent</option>
              </select>
            </div>

            <div className="flex justify-end sm:col-span-1">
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
            Loading testimonials...
          </CardContent>
        </Card>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-[#4A5D5B]">
            No testimonials matched your current filters.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="space-y-3">
            {items.map((item) => {
              const isBusy = busyId === item.id;
              const publishBlocked = !item.consentDocumented;

              return (
                <Card key={item.id}>
                  <CardContent className="space-y-3 p-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <MessageSquareQuote className="h-4 w-4 text-[#1E5F5B]" />
                          <span className="font-semibold text-[#1A2423]">
                            {item.authorDisplayName}
                          </span>
                          {item.relationLabel ? (
                            <Badge variant="brand">{item.relationLabel}</Badge>
                          ) : null}
                          <ContentStatusBadge status={item.status} />
                          {item.consentDocumented ? (
                            <Badge variant="success">
                              <ShieldCheck className="h-3 w-3" />
                              Consent Documented
                              {item.consentReference
                                ? ` (${item.consentReference})`
                                : ''}
                            </Badge>
                          ) : (
                            <Badge variant="warning">
                              <ShieldAlert className="h-3 w-3" />
                              Consent Required
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-[#7A8C89]">
                          Order #{item.displayOrder} · Updated{' '}
                          {formatAdminTimestamp(item.updatedAt)}
                        </p>
                      </div>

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
                                ? 'Tick consent documented before publishing'
                                : 'Publish testimonial'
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
                              aria-label={`Delete testimonial from ${item.authorDisplayName}`}
                              onClick={() => setConfirmDeleteId(item.id)}
                            >
                              <Trash2 className="h-4 w-4 text-[#991B1B]" />
                            </Button>
                          )
                        ) : null}
                      </div>
                    </div>

                    <blockquote className="rounded-md border-l-4 border-[#1E5F5B] bg-[#F8FAF9] px-4 py-3 text-sm italic text-[#1A2423]">
                      “{item.quote}”
                    </blockquote>

                    {publishBlocked &&
                    canPublish &&
                    item.status !== 'PUBLISHED' ? (
                      <p className="text-xs text-[#92400E]">
                        Publish disabled: tick <strong>Consent Documented</strong>{' '}
                        inside Edit before making this testimonial public.
                      </p>
                    ) : null}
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
          aria-labelledby="testimonial-modal-title"
        >
          <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-[#D8E3E1] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E6ECEA] px-5 py-4">
              <h3
                id="testimonial-modal-title"
                className="text-base font-semibold text-[#1A2423]"
              >
                {editingItem
                  ? `Edit Testimonial: ${editingItem.authorDisplayName}`
                  : 'Add Testimonial'}
              </h3>
              <button
                type="button"
                onClick={() =>
                  submittingMode === null ? setModalOpen(false) : undefined
                }
                aria-label="Close testimonial modal"
                className="rounded-md p-1.5 text-[#4A5D5B] hover:bg-[#EEF4F3] hover:text-[#1A2423]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {formError ? <Alert variant="destructive">{formError}</Alert> : null}

              {publishBlockedNoConsent ? (
                <Alert variant="warning">
                  <span>
                    <strong>Publish Disabled Pending Consent:</strong> Tick{' '}
                    <em>Written Consent Documented</em> below to enable
                    publishing. Drafts without documented consent remain
                    private.
                  </span>
                </Alert>
              ) : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="test-author">
                    Author Display Name (Use Initials) *
                  </Label>
                  <Input
                    id="test-author"
                    value={form.authorDisplayName}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        authorDisplayName: e.target.value,
                      }))
                    }
                    maxLength={120}
                    placeholder="e.g., Family Member (A.S.)"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="test-relation">Relation Label</Label>
                  <Input
                    id="test-relation"
                    value={form.relationLabel}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        relationLabel: e.target.value,
                      }))
                    }
                    maxLength={100}
                    placeholder="e.g., Family Caregiver"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="test-quote">Quote *</Label>
                <textarea
                  id="test-quote"
                  rows={4}
                  value={form.quote}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, quote: e.target.value }))
                  }
                  maxLength={2000}
                  placeholder="Verified anonymized reflection..."
                  className={TEXTAREA_CLASSES}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="test-consent-ref">
                    Internal Consent Reference
                  </Label>
                  <Input
                    id="test-consent-ref"
                    value={form.consentReference}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        consentReference: e.target.value,
                      }))
                    }
                    maxLength={150}
                    placeholder="e.g., CONSENT-2026-014"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="test-order">Display Order</Label>
                  <Input
                    id="test-order"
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
                    checked={form.consentDocumented}
                    disabled={editingItem?.status === 'PUBLISHED'}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        consentDocumented: e.target.checked,
                      }))
                    }
                    className="mt-0.5 h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B] focus:ring-[#1E5F5B]"
                  />
                  <span>
                    <strong className="block">
                      Written Consent Documented
                    </strong>
                    <span className="text-xs text-[#4A5D5B]">
                      Confirm signed/documented permission is filed and
                      identifying details remain confidential.{' '}
                      {editingItem?.status === 'PUBLISHED'
                        ? '(Unpublish first to revoke documentation.)'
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
                  disabled={submittingMode !== null || publishBlockedNoConsent}
                  title={
                    publishBlockedNoConsent
                      ? 'Written consent documented must be checked before publishing'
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
    </div>
  );
}
