import * as React from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  FolderPlus,
  Globe,
  HelpCircle,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { ContentStatusBadge } from '@/components/cms/ContentStatusBadge';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/context/auth-context';
import {
  ApiClientError,
  createAdminFaq,
  createAdminFaqCategory,
  deleteAdminFaq,
  deleteAdminFaqCategory,
  fetchAdminFaqCategories,
  fetchAdminFaqs,
  publishAdminFaq,
  unpublishAdminFaq,
  updateAdminFaq,
  updateAdminFaqCategory,
} from '@/lib/api-client';
import { cn } from '@/lib/utils';
import {
  CONTENT_STATUS_OPTIONS,
  formatAdminTimestamp,
  slugifyValue,
  type AdminFaqCategoryView,
  type AdminFaqView,
  type ContentStatus,
  type FaqFilterParams,
} from '@/types/cms';

const SELECT_CLASSES =
  'h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const TEXTAREA_CLASSES =
  'w-full rounded-md border border-[#D8E3E1] bg-white px-3 py-2 text-sm text-[#1A2423] placeholder:text-[#7A8C89] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const INITIAL_FILTERS: FaqFilterParams = {
  page: 1,
  limit: 20,
  categoryId: '',
  status: '',
  search: '',
};

interface CategoryFormState {
  name: string;
  slug: string;
  slugTouched: boolean;
  displayOrder: string;
}

interface FaqFormState {
  categoryId: string;
  question: string;
  answer: string;
  displayOrder: string;
}

export function FaqsAdminPage() {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('content:write');
  const canPublish = hasPermission('content:publish');
  const canDelete = hasPermission('content:delete');

  const [categories, setCategories] = React.useState<AdminFaqCategoryView[]>(
    [],
  );
  const [filters, setFilters] =
    React.useState<FaqFilterParams>(INITIAL_FILTERS);
  const [searchDraft, setSearchDraft] = React.useState('');
  const [faqs, setFaqs] = React.useState<AdminFaqView[]>([]);
  const [meta, setMeta] = React.useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
  });

  const [loadingCategories, setLoadingCategories] = React.useState(true);
  const [loadingFaqs, setLoadingFaqs] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [catModalOpen, setCatModalOpen] = React.useState(false);
  const [editingCat, setEditingCat] =
    React.useState<AdminFaqCategoryView | null>(null);
  const [catForm, setCatForm] = React.useState<CategoryFormState>({
    name: '',
    slug: '',
    slugTouched: false,
    displayOrder: '0',
  });
  const [catFormError, setCatFormError] = React.useState<string | null>(null);
  const [savingCat, setSavingCat] = React.useState(false);
  const [confirmDeleteCatId, setConfirmDeleteCatId] = React.useState<
    string | null
  >(null);

  const [faqModalOpen, setFaqModalOpen] = React.useState(false);
  const [editingFaq, setEditingFaq] = React.useState<AdminFaqView | null>(null);
  const [faqForm, setFaqForm] = React.useState<FaqFormState>({
    categoryId: '',
    question: '',
    answer: '',
    displayOrder: '0',
  });
  const [faqFormError, setFaqFormError] = React.useState<string | null>(null);
  const [submittingFaqMode, setSubmittingFaqMode] = React.useState<
    'save' | 'publish' | null
  >(null);

  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [confirmDeleteFaqId, setConfirmDeleteFaqId] = React.useState<
    string | null
  >(null);

  const loadCategories = React.useCallback(async () => {
    setLoadingCategories(true);
    try {
      const list = await fetchAdminFaqCategories();
      setCategories(list);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to load FAQ categories.',
      );
    } finally {
      setLoadingCategories(false);
    }
  }, []);

  const loadFaqs = React.useCallback(async (activeFilters: FaqFilterParams) => {
    setLoadingFaqs(true);
    try {
      const res = await fetchAdminFaqs(activeFilters);
      setFaqs(res.data);
      if (res.meta) setMeta(res.meta);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Unable to load FAQs.',
      );
    } finally {
      setLoadingFaqs(false);
    }
  }, []);

  React.useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

  React.useEffect(() => {
    void loadFaqs(filters);
  }, [filters, loadFaqs]);

  React.useEffect(() => {
    if (!catModalOpen && !faqModalOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      if (catModalOpen && !savingCat) setCatModalOpen(false);
      if (faqModalOpen && submittingFaqMode === null) setFaqModalOpen(false);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [catModalOpen, faqModalOpen, savingCat, submittingFaqMode]);

  function openCreateCategory() {
    const nextOrder =
      categories.reduce((max, c) => Math.max(max, c.displayOrder), 0) + 1;
    setEditingCat(null);
    setCatForm({
      name: '',
      slug: '',
      slugTouched: false,
      displayOrder: String(nextOrder),
    });
    setCatFormError(null);
    setCatModalOpen(true);
  }

  function openEditCategory(cat: AdminFaqCategoryView) {
    setEditingCat(cat);
    setCatForm({
      name: cat.name,
      slug: cat.slug,
      slugTouched: true,
      displayOrder: String(cat.displayOrder),
    });
    setCatFormError(null);
    setCatModalOpen(true);
  }

  async function handleSaveCategory(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite) return;
    if (catForm.name.trim().length < 2) {
      setCatFormError('Category name must be at least 2 characters long.');
      return;
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(catForm.slug.trim().toLowerCase())) {
      setCatFormError(
        'Slug must contain only lowercase letters, numbers, and single hyphens.',
      );
      return;
    }
    const order = Number.parseInt(catForm.displayOrder, 10);
    if (Number.isNaN(order) || order < 0 || order > 10000) {
      setCatFormError('Display order must be a whole number between 0 and 10000.');
      return;
    }

    setSavingCat(true);
    setCatFormError(null);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        name: catForm.name.trim(),
        slug: catForm.slug.trim().toLowerCase(),
        displayOrder: order,
      };
      const saved = editingCat
        ? await updateAdminFaqCategory(editingCat.id, payload)
        : await createAdminFaqCategory(payload);
      setCatModalOpen(false);
      setNotice(
        editingCat
          ? `Updated category "${saved.name}".`
          : `Created FAQ category "${saved.name}".`,
      );
      await loadCategories();
    } catch (err) {
      setCatFormError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to save FAQ category.',
      );
    } finally {
      setSavingCat(false);
    }
  }

  async function handleMoveCategory(index: number, direction: -1 | 1) {
    if (!canWrite) return;
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= categories.length) return;

    const reordered = [...categories];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);

    setBusyId(moved.id);
    setError(null);
    setNotice(null);
    try {
      await Promise.all(
        reordered.map((cat, idx) =>
          updateAdminFaqCategory(cat.id, { displayOrder: idx + 1 }),
        ),
      );
      setNotice('Updated FAQ category order.');
      await loadCategories();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to reorder categories.',
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteCategory(cat: AdminFaqCategoryView) {
    if (!canDelete) return;
    setBusyId(cat.id);
    setError(null);
    setNotice(null);
    try {
      await deleteAdminFaqCategory(cat.id);
      setConfirmDeleteCatId(null);
      if (filters.categoryId === cat.id) {
        setFilters((prev) => ({ ...prev, categoryId: '', page: 1 }));
      }
      setNotice(`Deleted FAQ category "${cat.name}".`);
      await loadCategories();
    } catch (err) {
      setConfirmDeleteCatId(null);
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to delete FAQ category.',
      );
    } finally {
      setBusyId(null);
    }
  }

  function openCreateFaq() {
    const defaultCategoryId = filters.categoryId || categories[0]?.id || '';
    const nextOrder =
      faqs.reduce((max, f) => Math.max(max, f.displayOrder), 0) + 1;
    setEditingFaq(null);
    setFaqForm({
      categoryId: defaultCategoryId,
      question: '',
      answer: '',
      displayOrder: String(nextOrder),
    });
    setFaqFormError(null);
    setFaqModalOpen(true);
  }

  function openEditFaq(faq: AdminFaqView) {
    setEditingFaq(faq);
    setFaqForm({
      categoryId: faq.categoryId,
      question: faq.question,
      answer: faq.answer,
      displayOrder: String(faq.displayOrder),
    });
    setFaqFormError(null);
    setFaqModalOpen(true);
  }

  async function handleSaveFaq(publishAfterSave: boolean) {
    if (!canWrite) return;
    if (!faqForm.categoryId) {
      setFaqFormError('Select an FAQ category first.');
      return;
    }
    if (faqForm.question.trim().length < 5) {
      setFaqFormError('Question must be at least 5 characters long.');
      return;
    }
    if (faqForm.answer.trim().length < 5) {
      setFaqFormError('Answer must be at least 5 characters long.');
      return;
    }
    const order = Number.parseInt(faqForm.displayOrder, 10);
    if (Number.isNaN(order) || order < 0 || order > 10000) {
      setFaqFormError('Display order must be a whole number between 0 and 10000.');
      return;
    }

    setSubmittingFaqMode(publishAfterSave ? 'publish' : 'save');
    setFaqFormError(null);
    setError(null);
    setNotice(null);

    try {
      const payload = {
        categoryId: faqForm.categoryId,
        question: faqForm.question.trim(),
        answer: faqForm.answer.trim(),
        displayOrder: order,
      };
      const saved = editingFaq
        ? await updateAdminFaq(editingFaq.id, payload)
        : await createAdminFaq(payload);

      if (publishAfterSave && canPublish) {
        await publishAdminFaq(saved.id);
        setNotice('Saved and published FAQ item.');
      } else {
        setNotice(editingFaq ? 'Updated FAQ item.' : 'Created draft FAQ item.');
      }

      setFaqModalOpen(false);
      await Promise.all([loadFaqs(filters), loadCategories()]);
    } catch (err) {
      setFaqFormError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to save FAQ item.',
      );
    } finally {
      setSubmittingFaqMode(null);
    }
  }

  async function handleMoveFaq(index: number, direction: -1 | 1) {
    if (!canWrite) return;
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= faqs.length) return;

    const reordered = [...faqs];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);

    const baseOffset = (meta.page - 1) * meta.limit;
    setBusyId(moved.id);
    setError(null);
    setNotice(null);
    try {
      await Promise.all(
        reordered.map((item, idx) =>
          updateAdminFaq(item.id, { displayOrder: baseOffset + idx + 1 }),
        ),
      );
      setNotice('Updated FAQ display order.');
      await loadFaqs(filters);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to reorder FAQ items.',
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handlePublishFaq(
    faq: AdminFaqView,
    action: 'publish' | 'unpublish',
  ) {
    if (!canPublish) return;
    setBusyId(faq.id);
    setError(null);
    setNotice(null);
    try {
      const updated =
        action === 'publish'
          ? await publishAdminFaq(faq.id)
          : await unpublishAdminFaq(faq.id);
      setFaqs((prev) =>
        prev.map((row) => (row.id === updated.id ? updated : row)),
      );
      setNotice(
        action === 'publish'
          ? 'FAQ item published to the public website.'
          : 'FAQ item unpublished.',
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : `Unable to ${action} FAQ item.`,
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteFaq(faq: AdminFaqView) {
    if (!canDelete) return;
    setBusyId(faq.id);
    setError(null);
    setNotice(null);
    try {
      await deleteAdminFaq(faq.id);
      setConfirmDeleteFaqId(null);
      setNotice('Deleted FAQ item.');
      await Promise.all([loadFaqs(filters), loadCategories()]);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to delete FAQ item.',
      );
    } finally {
      setBusyId(null);
    }
  }

  function handleSearchSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilters((prev) => ({ ...prev, search: searchDraft.trim(), page: 1 }));
  }

  const canReorderFaqs =
    !filters.search && !filters.status && faqs.length > 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold text-[#1A2423]">
            FAQs &amp; Category Management
          </h2>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Organize frequently asked questions into ordered categories for the
            public FAQ page.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canWrite ? (
            <>
              <Button type="button" variant="outline" onClick={openCreateCategory}>
                <FolderPlus className="h-4 w-4" />
                Add Category
              </Button>
              <Button
                type="button"
                onClick={openCreateFaq}
                disabled={categories.length === 0}
              >
                <Plus className="h-4 w-4" />
                New FAQ
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Categories Column */}
        <Card className="lg:col-span-4">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold text-[#1A2423]">
              FAQ Categories ({categories.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 p-3 pt-0">
            <button
              type="button"
              onClick={() =>
                setFilters((prev) => ({ ...prev, categoryId: '', page: 1 }))
              }
              className={cn(
                'flex w-full cursor-pointer items-center justify-between rounded-md border px-3 py-2 text-left text-xs font-medium transition-colors',
                !filters.categoryId
                  ? 'border-[#1E5F5B] bg-[#EEF4F3] text-[#1E5F5B]'
                  : 'border-transparent bg-white text-[#4A5D5B] hover:border-[#D8E3E1]',
              )}
            >
              <span>All Categories</span>
              <Badge variant="neutral">
                {categories.reduce((sum, c) => sum + c.faqCount, 0)}
              </Badge>
            </button>

            {loadingCategories ? (
              <p className="p-3 text-xs text-[#4A5D5B]">Loading categories...</p>
            ) : categories.length === 0 ? (
              <p className="p-3 text-xs text-[#4A5D5B]">
                No categories yet. Add a category first.
              </p>
            ) : (
              categories.map((cat, index) => {
                const isSelected = filters.categoryId === cat.id;
                const isBusy = busyId === cat.id;

                return (
                  <div
                    key={cat.id}
                    className={cn(
                      'rounded-md border p-3 transition-colors',
                      isSelected
                        ? 'border-[#1E5F5B] bg-[#EEF4F3]/70'
                        : 'border-[#E6ECEA] bg-white',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setFilters((prev) => ({
                            ...prev,
                            categoryId: cat.id,
                            page: 1,
                          }))
                        }
                        className="min-w-0 flex-1 cursor-pointer text-left"
                      >
                        <p className="truncate text-sm font-semibold text-[#1A2423]">
                          {cat.name}
                        </p>
                        <p className="text-[11px] text-[#7A8C89]">
                          /{cat.slug} · Order #{cat.displayOrder}
                        </p>
                      </button>
                      <Badge variant="brand">{cat.faqCount} FAQs</Badge>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1 border-t border-[#E6ECEA] pt-2">
                      {canWrite ? (
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            aria-label={`Move ${cat.name} up`}
                            disabled={index === 0 || isBusy}
                            onClick={() => void handleMoveCategory(index, -1)}
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            aria-label={`Move ${cat.name} down`}
                            disabled={
                              index === categories.length - 1 || isBusy
                            }
                            onClick={() => void handleMoveCategory(index, 1)}
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-xs"
                            disabled={isBusy}
                            onClick={() => openEditCategory(cat)}
                          >
                            <Pencil className="h-3 w-3" />
                            Edit
                          </Button>
                        </div>
                      ) : (
                        <span />
                      )}

                      {canDelete ? (
                        confirmDeleteCatId === cat.id ? (
                          <div className="flex items-center gap-1">
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              className="h-7 px-2 text-xs"
                              disabled={isBusy}
                              onClick={() => void handleDeleteCategory(cat)}
                            >
                              Confirm
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-xs"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteCatId(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            aria-label={`Delete category ${cat.name}`}
                            title={
                              cat.faqCount > 0
                                ? 'Move or delete FAQs first before deleting category'
                                : 'Delete empty category'
                            }
                            onClick={() => setConfirmDeleteCatId(cat.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-[#991B1B]" />
                          </Button>
                        )
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* FAQs Column */}
        <div className="space-y-4 lg:col-span-8">
          <Card>
            <CardContent className="p-4">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-10">
                <form
                  onSubmit={handleSearchSubmit}
                  className="flex gap-2 md:col-span-6"
                >
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7A8C89]" />
                    <Input
                      value={searchDraft}
                      onChange={(e) => setSearchDraft(e.target.value)}
                      placeholder="Search FAQ question or answer..."
                      className="pl-9"
                      aria-label="Search FAQs"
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
                    aria-label="Filter FAQs by status"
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

                <div className="flex justify-end md:col-span-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Reset FAQ filters"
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

          {loadingFaqs ? (
            <Card>
              <CardContent className="p-8 text-center text-sm text-[#4A5D5B]">
                Loading FAQ items...
              </CardContent>
            </Card>
          ) : faqs.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-sm text-[#4A5D5B]">
                No FAQ items matched your filters.
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {faqs.map((faq, index) => {
                const isBusy = busyId === faq.id;

                return (
                  <Card key={faq.id}>
                    <CardContent className="space-y-3 p-4">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <HelpCircle className="h-4 w-4 text-[#1E5F5B]" />
                            <Badge variant="brand">{faq.category.name}</Badge>
                            <ContentStatusBadge status={faq.status} />
                            <span className="text-xs font-medium text-[#7A8C89]">
                              Order #{faq.displayOrder}
                            </span>
                          </div>
                          <h3 className="text-sm font-semibold text-[#1A2423]">
                            {faq.question}
                          </h3>
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                          {canWrite && canReorderFaqs ? (
                            <>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label="Move FAQ up"
                                disabled={index === 0 || isBusy}
                                onClick={() => void handleMoveFaq(index, -1)}
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label="Move FAQ down"
                                disabled={index === faqs.length - 1 || isBusy}
                                onClick={() => void handleMoveFaq(index, 1)}
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </Button>
                            </>
                          ) : null}

                          {canWrite ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => openEditFaq(faq)}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </Button>
                          ) : null}

                          {canPublish && faq.status !== 'PUBLISHED' ? (
                            <Button
                              type="button"
                              size="sm"
                              disabled={isBusy}
                              onClick={() =>
                                void handlePublishFaq(faq, 'publish')
                              }
                            >
                              <Globe className="h-3.5 w-3.5" />
                              Publish
                            </Button>
                          ) : null}

                          {canPublish && faq.status === 'PUBLISHED' ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={isBusy}
                              onClick={() =>
                                void handlePublishFaq(faq, 'unpublish')
                              }
                            >
                              Unpublish
                            </Button>
                          ) : null}

                          {canDelete ? (
                            confirmDeleteFaqId === faq.id ? (
                              <div className="flex items-center gap-1">
                                <Button
                                  type="button"
                                  variant="destructive"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => void handleDeleteFaq(faq)}
                                >
                                  Confirm
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteFaqId(null)}
                                >
                                  Cancel
                                </Button>
                              </div>
                            ) : (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label={`Delete FAQ ${faq.question}`}
                                onClick={() => setConfirmDeleteFaqId(faq.id)}
                              >
                                <Trash2 className="h-4 w-4 text-[#991B1B]" />
                              </Button>
                            )
                          ) : null}
                        </div>
                      </div>

                      <p className="rounded-md bg-[#F8FAF9] px-3 py-2 text-xs text-[#4A5D5B]">
                        {faq.answer}
                      </p>
                      <p className="text-[11px] text-[#7A8C89]">
                        Updated {formatAdminTimestamp(faq.updatedAt)}
                      </p>
                    </CardContent>
                  </Card>
                );
              })}

              {meta.totalPages > 1 ? (
                <div className="flex items-center justify-between pt-2 text-xs text-[#4A5D5B]">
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
        </div>
      </div>

      {/* Category Modal */}
      {catModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2423]/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="faq-cat-modal-title"
        >
          <div className="w-full max-w-md overflow-hidden rounded-lg border border-[#D8E3E1] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E6ECEA] px-5 py-4">
              <h3
                id="faq-cat-modal-title"
                className="text-base font-semibold text-[#1A2423]"
              >
                {editingCat
                  ? `Edit Category: ${editingCat.name}`
                  : 'Create FAQ Category'}
              </h3>
              <button
                type="button"
                onClick={() => (!savingCat ? setCatModalOpen(false) : undefined)}
                aria-label="Close category modal"
                className="rounded-md p-1.5 text-[#4A5D5B] hover:bg-[#EEF4F3] hover:text-[#1A2423]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveCategory} className="space-y-4 p-5">
              {catFormError ? (
                <Alert variant="destructive">{catFormError}</Alert>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="cat-name">Category Name *</Label>
                <Input
                  id="cat-name"
                  value={catForm.name}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setCatForm((prev) => ({
                      ...prev,
                      name: nextName,
                      slug:
                        !prev.slugTouched && !editingCat
                          ? slugifyValue(nextName)
                          : prev.slug,
                    }));
                  }}
                  maxLength={100}
                  placeholder="e.g., Family Support"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cat-slug">URL Slug *</Label>
                <Input
                  id="cat-slug"
                  value={catForm.slug}
                  onChange={(e) =>
                    setCatForm((prev) => ({
                      ...prev,
                      slug: e.target.value,
                      slugTouched: true,
                    }))
                  }
                  maxLength={100}
                  placeholder="family-support"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cat-order">Display Order</Label>
                <Input
                  id="cat-order"
                  type="number"
                  min={0}
                  max={10000}
                  value={catForm.displayOrder}
                  onChange={(e) =>
                    setCatForm((prev) => ({
                      ...prev,
                      displayOrder: e.target.value,
                    }))
                  }
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCatModalOpen(false)}
                  disabled={savingCat}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={savingCat}>
                  <Save className="h-3.5 w-3.5" />
                  {savingCat ? 'Saving...' : 'Save Category'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* FAQ Item Modal */}
      {faqModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2423]/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="faq-item-modal-title"
        >
          <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-[#D8E3E1] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E6ECEA] px-5 py-4">
              <h3
                id="faq-item-modal-title"
                className="text-base font-semibold text-[#1A2423]"
              >
                {editingFaq ? 'Edit FAQ Item' : 'Create FAQ Item'}
              </h3>
              <button
                type="button"
                onClick={() =>
                  submittingFaqMode === null ? setFaqModalOpen(false) : undefined
                }
                aria-label="Close FAQ modal"
                className="rounded-md p-1.5 text-[#4A5D5B] hover:bg-[#EEF4F3] hover:text-[#1A2423]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {faqFormError ? (
                <Alert variant="destructive">{faqFormError}</Alert>
              ) : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="faq-cat">Category *</Label>
                  <select
                    id="faq-cat"
                    value={faqForm.categoryId}
                    onChange={(e) =>
                      setFaqForm((prev) => ({
                        ...prev,
                        categoryId: e.target.value,
                      }))
                    }
                    className={SELECT_CLASSES}
                  >
                    <option value="">Select Category</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="faq-order">Display Order</Label>
                  <Input
                    id="faq-order"
                    type="number"
                    min={0}
                    max={10000}
                    value={faqForm.displayOrder}
                    onChange={(e) =>
                      setFaqForm((prev) => ({
                        ...prev,
                        displayOrder: e.target.value,
                      }))
                    }
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="faq-question">Question *</Label>
                <textarea
                  id="faq-question"
                  rows={2}
                  value={faqForm.question}
                  onChange={(e) =>
                    setFaqForm((prev) => ({
                      ...prev,
                      question: e.target.value,
                    }))
                  }
                  maxLength={1000}
                  placeholder="Enter a clear, supportive question..."
                  className={TEXTAREA_CLASSES}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="faq-answer">Answer *</Label>
                <textarea
                  id="faq-answer"
                  rows={5}
                  value={faqForm.answer}
                  onChange={(e) =>
                    setFaqForm((prev) => ({ ...prev, answer: e.target.value }))
                  }
                  maxLength={10000}
                  placeholder="Enter the verified answer..."
                  className={TEXTAREA_CLASSES}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#E6ECEA] px-5 py-3.5">
              <Button
                type="button"
                variant="outline"
                onClick={() => setFaqModalOpen(false)}
                disabled={submittingFaqMode !== null}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleSaveFaq(false)}
                disabled={submittingFaqMode !== null}
              >
                <Save className="h-3.5 w-3.5" />
                {submittingFaqMode === 'save'
                  ? 'Saving...'
                  : editingFaq
                    ? 'Save Changes'
                    : 'Save as Draft'}
              </Button>
              {canPublish ? (
                <Button
                  type="button"
                  onClick={() => void handleSaveFaq(true)}
                  disabled={submittingFaqMode !== null}
                >
                  <Globe className="h-3.5 w-3.5" />
                  {submittingFaqMode === 'publish'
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
