import * as React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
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
  createAdminBlogArticle,
  createPreviewToken,
  deleteAdminBlogArticle,
  fetchAdminBlogArticles,
  publishAdminBlogArticle,
  unpublishAdminBlogArticle,
  updateAdminBlogArticle,
} from '@/lib/api-client';
import {
  BLOG_TOPIC_SUGGESTIONS,
  CONTENT_STATUS_OPTIONS,
  formatAdminTimestamp,
  slugifyValue,
  type ActiveMediaRefView,
  type BlogArticleView,
  type BlogFilterParams,
  type ContentStatus,
} from '@/types/cms';
import type { MediaAssetView } from '@/types/media';

const SELECT_CLASSES =
  'h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const TEXTAREA_CLASSES =
  'w-full rounded-md border border-[#D8E3E1] bg-white px-3 py-2 text-sm text-[#1A2423] placeholder:text-[#7A8C89] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const INITIAL_FILTERS: BlogFilterParams = {
  page: 1,
  limit: 20,
  search: '',
  status: '',
  topic: '',
  isMedicalTopic: '',
};

interface BlogFormState {
  title: string;
  slug: string;
  slugTouched: boolean;
  topic: string;
  authorName: string;
  excerpt: string;
  content: string;
  isMedicalTopic: boolean;
  medicallyReviewed: boolean;
  reviewerName: string;
  coverMediaId: string | null;
  coverMedia: ActiveMediaRefView | null;
  seoTitle: string;
  seoDescription: string;
}

function emptyBlogForm(defaultAuthor: string): BlogFormState {
  return {
    title: '',
    slug: '',
    slugTouched: false,
    topic: 'Family Support',
    authorName: defaultAuthor,
    excerpt: '',
    content: '',
    isMedicalTopic: false,
    medicallyReviewed: false,
    reviewerName: '',
    coverMediaId: null,
    coverMedia: null,
    seoTitle: '',
    seoDescription: '',
  };
}

function formFromArticle(article: BlogArticleView): BlogFormState {
  return {
    title: article.title,
    slug: article.slug,
    slugTouched: true,
    topic: article.topic,
    authorName: article.authorName,
    excerpt: article.excerpt,
    content: article.content,
    isMedicalTopic: article.isMedicalTopic,
    medicallyReviewed: article.medicallyReviewed,
    reviewerName: article.reviewerName ?? '',
    coverMediaId: article.coverMediaId,
    coverMedia: article.coverMedia,
    seoTitle: article.seoTitle ?? '',
    seoDescription: article.seoDescription ?? '',
  };
}

export function BlogAdminPage() {
  const { user, hasPermission } = useAuth();
  const canWrite = hasPermission('content:write');
  const canPublish = hasPermission('content:publish');
  const canDelete = hasPermission('content:delete');

  const defaultAuthor =
    user?.fullName || 'Bolpur Shanti Foundation Editorial Team';

  const [filters, setFilters] =
    React.useState<BlogFilterParams>(INITIAL_FILTERS);
  const [searchDraft, setSearchDraft] = React.useState('');
  const [articles, setArticles] = React.useState<BlogArticleView[]>([]);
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
  const [editingArticle, setEditingArticle] =
    React.useState<BlogArticleView | null>(null);
  const [form, setForm] = React.useState<BlogFormState>(() =>
    emptyBlogForm(defaultAuthor),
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

  const loadArticles = React.useCallback(
    async (activeFilters: BlogFilterParams) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchAdminBlogArticles(activeFilters);
        setArticles(res.data);
        if (res.meta) setMeta(res.meta);
      } catch (err) {
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load blog articles.',
        );
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  React.useEffect(() => {
    void loadArticles(filters);
  }, [filters, loadArticles]);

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

  const existingTopics = React.useMemo(
    () => articles.map((article) => article.topic),
    [articles],
  );

  function openCreateModal() {
    setEditingArticle(null);
    setForm(emptyBlogForm(defaultAuthor));
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(article: BlogArticleView) {
    setEditingArticle(article);
    setForm(formFromArticle(article));
    setFormError(null);
    setModalOpen(true);
  }

  function validateForm(): boolean {
    if (form.title.trim().length < 2) {
      setFormError('Article title must be at least 2 characters long.');
      return false;
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(form.slug.trim().toLowerCase())) {
      setFormError(
        'Slug must contain only lowercase letters, numbers, and single hyphens.',
      );
      return false;
    }
    if (form.topic.trim().length < 2) {
      setFormError('Topic must be at least 2 characters long.');
      return false;
    }
    if (form.authorName.trim().length < 2) {
      setFormError('Author name is required.');
      return false;
    }
    if (form.excerpt.trim().length < 10) {
      setFormError('Excerpt must be at least 10 characters long.');
      return false;
    }
    if (form.content.trim().length < 20) {
      setFormError('Article body must be at least 20 characters long.');
      return false;
    }
    return true;
  }

  async function handleFormSubmit(publishAfterSave: boolean) {
    if (!canWrite) return;
    if (publishAfterSave && form.isMedicalTopic && !form.medicallyReviewed) {
      setFormError(
        'Medical review confirmation is required before publishing a medical topic post.',
      );
      return;
    }
    if (!validateForm()) return;

    setSubmittingMode(publishAfterSave ? 'publish' : 'save');
    setFormError(null);
    setError(null);
    setNotice(null);

    try {
      const payload = {
        slug: form.slug.trim().toLowerCase(),
        title: form.title.trim(),
        excerpt: form.excerpt.trim(),
        content: form.content.trim(),
        topic: form.topic.trim(),
        authorName: form.authorName.trim(),
        isMedicalTopic: form.isMedicalTopic,
        medicallyReviewed: form.medicallyReviewed,
        reviewerName: form.reviewerName.trim()
          ? form.reviewerName.trim()
          : null,
        coverMediaId: form.coverMediaId,
        seoTitle: form.seoTitle.trim() ? form.seoTitle.trim() : null,
        seoDescription: form.seoDescription.trim()
          ? form.seoDescription.trim()
          : null,
      };

      const saved = editingArticle
        ? await updateAdminBlogArticle(editingArticle.id, payload)
        : await createAdminBlogArticle(payload);

      if (publishAfterSave && canPublish) {
        await publishAdminBlogArticle(saved.id);
        setNotice(`Saved and published "${saved.title}".`);
      } else {
        setNotice(
          editingArticle
            ? `Updated blog article "${saved.title}".`
            : `Created draft blog article "${saved.title}".`,
        );
      }

      setModalOpen(false);
      await loadArticles(filters);
    } catch (err) {
      setFormError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to save blog article.',
      );
    } finally {
      setSubmittingMode(null);
    }
  }

  async function handlePublishAction(
    article: BlogArticleView,
    action: 'publish' | 'unpublish',
  ) {
    if (!canPublish) return;
    if (
      action === 'publish' &&
      article.isMedicalTopic &&
      !article.medicallyReviewed
    ) {
      setError(
        `Cannot publish medical article "${article.title}" until medicallyReviewed is confirmed.`,
      );
      return;
    }

    setBusyId(article.id);
    setError(null);
    setNotice(null);
    try {
      const updated =
        action === 'publish'
          ? await publishAdminBlogArticle(article.id)
          : await unpublishAdminBlogArticle(article.id);
      setArticles((prev) =>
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
          : `Unable to ${action} blog article.`,
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handlePreview(article: BlogArticleView) {
    setBusyId(article.id);
    setError(null);
    try {
      const tokenRes = await createPreviewToken('blog', article.slug);
      window.open(tokenRes.previewUrl, '_blank', 'noopener,noreferrer');
      setNotice(`Opened preview for "/${article.slug}" in a new tab.`);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to open blog preview.',
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(article: BlogArticleView) {
    if (!canDelete) return;
    setBusyId(article.id);
    setError(null);
    setNotice(null);
    try {
      await deleteAdminBlogArticle(article.id);
      setConfirmDeleteId(null);
      setNotice(`Removed blog article "${article.title}".`);
      await loadArticles(filters);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to delete blog article.',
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

  const medicalPublishBlocked =
    form.isMedicalTopic && !form.medicallyReviewed;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold text-[#1A2423]">
            Recovery Awareness Blog
          </h2>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Author educational and awareness articles. Medical topic posts
            require clinical review confirmation before publishing.
          </p>
        </div>

        {canWrite ? (
          <Button type="button" onClick={openCreateModal}>
            <Plus className="h-4 w-4" />
            New Article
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
                  placeholder="Search title, excerpt, or author..."
                  className="pl-9"
                  aria-label="Search blog articles"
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
                value={filters.isMedicalTopic ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    isMedicalTopic: e.target.value as '' | 'true' | 'false',
                    page: 1,
                  }))
                }
                aria-label="Filter by medical topic"
                className={SELECT_CLASSES}
              >
                <option value="">All Topics</option>
                <option value="true">Medical Topics</option>
                <option value="false">General Awareness</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <Input
                value={filters.topic ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    topic: e.target.value,
                    page: 1,
                  }))
                }
                placeholder="Topic tag..."
                aria-label="Filter by topic name"
              />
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
            Loading blog articles...
          </CardContent>
        </Card>
      ) : articles.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-[#4A5D5B]">
            No blog articles matched your filters.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="space-y-3">
            {articles.map((article) => {
              const isBusy = busyId === article.id;
              const needsReview =
                article.isMedicalTopic && !article.medicallyReviewed;

              return (
                <Card key={article.id}>
                  <CardContent className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
                    <div className="flex items-start gap-3">
                      {article.coverMedia ? (
                        <img
                          src={article.coverMedia.publicUrl}
                          alt={article.coverMedia.altText}
                          className="h-14 w-20 shrink-0 rounded border border-[#D8E3E1] object-cover"
                        />
                      ) : null}
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-[#1A2423]">
                            {article.title}
                          </h3>
                          <Badge variant="brand">{article.topic}</Badge>
                          <ContentStatusBadge status={article.status} />
                          {article.isMedicalTopic ? (
                            needsReview ? (
                              <Badge variant="warning">
                                <AlertTriangle className="h-3 w-3" />
                                Medical Review Required
                              </Badge>
                            ) : (
                              <Badge variant="success">
                                <CheckCircle2 className="h-3 w-3" />
                                Medically Reviewed
                              </Badge>
                            )
                          ) : null}
                        </div>
                        <p className="text-xs text-[#4A5D5B]">
                          {article.excerpt}
                        </p>
                        <p className="text-[11px] text-[#7A8C89]">
                          By {article.authorName} · /{article.slug} · Updated{' '}
                          {formatAdminTimestamp(article.updatedAt)}
                        </p>
                        {needsReview &&
                        canPublish &&
                        article.status !== 'PUBLISHED' ? (
                          <p className="text-xs text-[#92400E]">
                            Publish disabled: confirm medical review before
                            publishing this medical topic post.
                          </p>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => void handlePreview(article)}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Preview
                      </Button>

                      {canWrite ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => openEditModal(article)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Edit
                        </Button>
                      ) : null}

                      {canPublish && article.status !== 'PUBLISHED' ? (
                        <Button
                          type="button"
                          size="sm"
                          disabled={isBusy || needsReview}
                          title={
                            needsReview
                              ? 'Tick medicallyReviewed before publishing'
                              : 'Publish article'
                          }
                          onClick={() =>
                            void handlePublishAction(article, 'publish')
                          }
                        >
                          <Globe className="h-3.5 w-3.5" />
                          Publish
                        </Button>
                      ) : null}

                      {canPublish && article.status === 'PUBLISHED' ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() =>
                            void handlePublishAction(article, 'unpublish')
                          }
                        >
                          Unpublish
                        </Button>
                      ) : null}

                      {canDelete ? (
                        confirmDeleteId === article.id ? (
                          <div className="flex items-center gap-1">
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => void handleDelete(article)}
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
                            aria-label={`Delete ${article.title}`}
                            onClick={() => setConfirmDeleteId(article.id)}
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
          aria-labelledby="blog-modal-title"
        >
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-[#D8E3E1] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E6ECEA] px-5 py-4">
              <h3
                id="blog-modal-title"
                className="text-base font-semibold text-[#1A2423]"
              >
                {editingArticle
                  ? `Edit Article: ${editingArticle.title}`
                  : 'Create Blog Article'}
              </h3>
              <button
                type="button"
                onClick={() =>
                  submittingMode === null ? setModalOpen(false) : undefined
                }
                aria-label="Close blog modal"
                className="rounded-md p-1.5 text-[#4A5D5B] hover:bg-[#EEF4F3] hover:text-[#1A2423]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {formError ? <Alert variant="destructive">{formError}</Alert> : null}

              {medicalPublishBlocked ? (
                <Alert variant="warning">
                  <span>
                    <strong>Publish Disabled Pending Medical Review:</strong>{' '}
                    Articles marked as <em>Medical / Clinical Topic</em> cannot
                    be published unless <em>Medically Reviewed</em> is ticked
                    below.
                  </span>
                </Alert>
              ) : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="blog-title">Article Title *</Label>
                  <Input
                    id="blog-title"
                    value={form.title}
                    onChange={(e) => {
                      const nextTitle = e.target.value;
                      setForm((prev) => ({
                        ...prev,
                        title: nextTitle,
                        slug:
                          !prev.slugTouched && !editingArticle
                            ? slugifyValue(nextTitle)
                            : prev.slug,
                      }));
                    }}
                    maxLength={220}
                    placeholder="e.g., Supporting a Loved One Through Recovery"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="blog-slug">URL Slug *</Label>
                  <Input
                    id="blog-slug"
                    value={form.slug}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        slug: e.target.value,
                        slugTouched: true,
                      }))
                    }
                    maxLength={160}
                    placeholder="supporting-family-recovery"
                  />
                </div>

                <SuggestedSelectField
                  id="blog-topic"
                  label="Topic *"
                  value={form.topic}
                  onChange={(nextTopic) =>
                    setForm((prev) => ({ ...prev, topic: nextTopic }))
                  }
                  suggestions={BLOG_TOPIC_SUGGESTIONS}
                  existingValues={existingTopics}
                  customOptionLabel="Other / Custom topic..."
                  customPlaceholder="Enter custom topic (e.g., Aftercare)"
                  customAriaLabel="Custom topic"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="blog-author">Author Name *</Label>
                <Input
                  id="blog-author"
                  value={form.authorName}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, authorName: e.target.value }))
                  }
                  maxLength={120}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="blog-excerpt">Excerpt *</Label>
                <textarea
                  id="blog-excerpt"
                  rows={2}
                  value={form.excerpt}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, excerpt: e.target.value }))
                  }
                  maxLength={1200}
                  placeholder="2-3 sentence summary shown on article listing cards"
                  className={TEXTAREA_CLASSES}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="blog-content">
                  Article Body (Plain text or safe HTML) *
                </Label>
                <textarea
                  id="blog-content"
                  rows={7}
                  value={form.content}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, content: e.target.value }))
                  }
                  maxLength={50000}
                  placeholder="<p>Educational guidance and awareness narrative...</p>"
                  className={TEXTAREA_CLASSES}
                />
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

              {/* Medical Review Section */}
              <div className="space-y-3 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-4">
                <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[#1A2423]">
                  <input
                    type="checkbox"
                    checked={form.isMedicalTopic}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        isMedicalTopic: e.target.checked,
                      }))
                    }
                    className="mt-0.5 h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B] focus:ring-[#1E5F5B]"
                  />
                  <span>
                    <strong className="block">Medical / Clinical Topic</strong>
                    <span className="text-xs text-[#4A5D5B]">
                      Enable if this article covers clinical treatment,
                      detoxification, or medical recovery information.
                    </span>
                  </span>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[#1A2423]">
                  <input
                    type="checkbox"
                    checked={form.medicallyReviewed}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        medicallyReviewed: e.target.checked,
                      }))
                    }
                    className="mt-0.5 h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B] focus:ring-[#1E5F5B]"
                  />
                  <span>
                    <strong className="block">Medically Reviewed</strong>
                    <span className="text-xs text-[#4A5D5B]">
                      Confirm accuracy has been verified by authorised
                      clinical/medical personnel.
                    </span>
                  </span>
                </label>

                <div className="space-y-1.5">
                  <Label htmlFor="blog-reviewer">Reviewer Name (Optional)</Label>
                  <Input
                    id="blog-reviewer"
                    value={form.reviewerName}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        reviewerName: e.target.value,
                      }))
                    }
                    maxLength={120}
                    placeholder="e.g., Clinical Review Board"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="blog-seo-title">SEO Title (Optional)</Label>
                  <Input
                    id="blog-seo-title"
                    value={form.seoTitle}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, seoTitle: e.target.value }))
                    }
                    maxLength={160}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="blog-seo-desc">
                    SEO Description (Optional)
                  </Label>
                  <Input
                    id="blog-seo-desc"
                    value={form.seoDescription}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        seoDescription: e.target.value,
                      }))
                    }
                    maxLength={320}
                  />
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
                  : editingArticle
                    ? 'Save Changes'
                    : 'Save as Draft'}
              </Button>
              {canPublish ? (
                <Button
                  type="button"
                  onClick={() => void handleFormSubmit(true)}
                  disabled={submittingMode !== null || medicalPublishBlocked}
                  title={
                    medicalPublishBlocked
                      ? 'Confirm medical review before publishing'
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
        defaultCategory="blog"
        title="Select Blog Cover Image"
      />
    </div>
  );
}
