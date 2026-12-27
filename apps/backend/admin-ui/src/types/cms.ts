export type ContentStatus = 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED';

export type PreviewEntityType = 'page' | 'service' | 'blog' | 'announcement';

export interface ActiveMediaRefView {
  id: string;
  publicUrl: string;
  altText: string;
  width: number | null;
  height: number | null;
  focusX: number;
  focusY: number;
  zoom: number;
}

export interface PublishedPageSectionSnapshot {
  sectionKey: string;
  heading: string | null;
  subheading: string | null;
  bodyJson: unknown;
  displayOrder: number;
  isVisible: boolean;
}

export interface PublishedPageSnapshot {
  title: string;
  seoTitle: string | null;
  seoDescription: string | null;
  publishedAt: string | null;
  sections: PublishedPageSectionSnapshot[];
}

export interface PageSectionView {
  id: string;
  sectionKey: string;
  heading: string | null;
  subheading: string | null;
  bodyJson: unknown;
  displayOrder: number;
  isVisible: boolean;
  updatedAt: string;
}

export interface WebsitePageView {
  id: string;
  slug: string;
  title: string;
  seoTitle: string | null;
  seoDescription: string | null;
  status: ContentStatus;
  publishedAt: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
  sections: PageSectionView[];
  publishedSnapshot?: PublishedPageSnapshot | null;
  isPreview?: boolean;
}

export interface PreviewTokenResponse {
  token: string;
  entityType: PreviewEntityType;
  slug: string;
  expiresAt: string;
  previewUrl: string;
}

export interface ServiceView {
  id: string;
  slug: string;
  title: string;
  shortSummary: string;
  description: string;
  category: string;
  isClinical: boolean;
  clinicalReviewed: boolean;
  coverMediaId: string | null;
  coverMedia: ActiveMediaRefView | null;
  displayOrder: number;
  status: ContentStatus;
  publishedAt: string | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ServiceFilterParams {
  page?: number;
  limit?: number;
  status?: ContentStatus | '';
  category?: string;
  isClinical?: '' | 'true' | 'false';
  search?: string;
}

export interface AdminStaffMemberView {
  id: string;
  fullName: string;
  designation: string;
  qualifications: string | null;
  qualificationsVerified: boolean;
  bio: string;
  photoMediaId: string | null;
  photoMedia: ActiveMediaRefView | null;
  displayOrder: number;
  status: ContentStatus;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StaffFilterParams {
  page?: number;
  limit?: number;
  status?: ContentStatus | '';
  qualificationsVerified?: '' | 'true' | 'false';
  search?: string;
}

export const CONTENT_STATUS_OPTIONS: readonly ContentStatus[] = [
  'DRAFT',
  'PUBLISHED',
  'UNPUBLISHED',
];

export const SERVICE_CATEGORY_SUGGESTIONS: readonly string[] = [
  'Rehabilitation',
  'Counselling',
  'Family Support',
  'Assessment',
  'Aftercare',
];

export function slugifyValue(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

export function formatAdminTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Not yet published';
  return new Date(iso).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export type GalleryCategory =
  | 'ACTIVITIES'
  | 'AWARENESS'
  | 'EVENTS'
  | 'CELEBRATIONS'
  | 'INFRASTRUCTURE';

export type GalleryMediaType = 'IMAGE' | 'VIDEO_EMBED';

export const GALLERY_CATEGORY_OPTIONS: ReadonlyArray<{
  value: GalleryCategory;
  label: string;
}> = [
    { value: 'ACTIVITIES', label: 'Activities' },
    { value: 'AWARENESS', label: 'Awareness Programmes' },
    { value: 'EVENTS', label: 'Events' },
    { value: 'CELEBRATIONS', label: 'Celebrations' },
    { value: 'INFRASTRUCTURE', label: 'Infrastructure' },
  ];

export interface GalleryItemView {
  id: string;
  title: string;
  caption: string | null;
  category: GalleryCategory;
  mediaType: GalleryMediaType;
  mediaId: string | null;
  media: ActiveMediaRefView | null;
  externalVideoUrl: string | null;
  consentVerified: boolean;
  eventDate: string | null;
  displayOrder: number;
  status: ContentStatus;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GalleryFilterParams {
  page?: number;
  limit?: number;
  status?: ContentStatus | '';
  category?: GalleryCategory | '';
  consentVerified?: '' | 'true' | 'false';
}

export interface AdminTestimonialView {
  id: string;
  authorDisplayName: string;
  relationLabel: string | null;
  quote: string;
  displayOrder: number;
  publishedAt: string | null;
  consentDocumented: boolean;
  consentReference: string | null;
  status: ContentStatus;
  createdAt: string;
  updatedAt: string;
}

export interface TestimonialFilterParams {
  page?: number;
  limit?: number;
  status?: ContentStatus | '';
  consentDocumented?: '' | 'true' | 'false';
}

export type AnnouncementType =
  | 'NOTICE'
  | 'EVENT'
  | 'AWARENESS_PROGRAMME'
  | 'UPDATE';

export const ANNOUNCEMENT_TYPE_OPTIONS: ReadonlyArray<{
  value: AnnouncementType;
  label: string;
}> = [
    { value: 'NOTICE', label: 'Notice' },
    { value: 'EVENT', label: 'Event' },
    { value: 'AWARENESS_PROGRAMME', label: 'Awareness Programme' },
    { value: 'UPDATE', label: 'Update' },
  ];

export interface AnnouncementView {
  id: string;
  slug: string;
  title: string;
  summary: string;
  body: string;
  announcementType: AnnouncementType;
  eventStartAt: string | null;
  coverMediaId: string | null;
  coverMedia: ActiveMediaRefView | null;
  isPinned: boolean;
  status: ContentStatus;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AnnouncementFilterParams {
  page?: number;
  limit?: number;
  status?: ContentStatus | '';
  announcementType?: AnnouncementType | '';
  isPinned?: '' | 'true' | 'false';
  search?: string;
}

export interface BlogArticleView {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  content: string;
  topic: string;
  authorName: string;
  isMedicalTopic: boolean;
  medicallyReviewed: boolean;
  reviewerName: string | null;
  coverMediaId: string | null;
  coverMedia: ActiveMediaRefView | null;
  seoTitle: string | null;
  seoDescription: string | null;
  status: ContentStatus;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BlogFilterParams {
  page?: number;
  limit?: number;
  status?: ContentStatus | '';
  topic?: string;
  isMedicalTopic?: '' | 'true' | 'false';
  search?: string;
}

export const BLOG_TOPIC_SUGGESTIONS: readonly string[] = [
  'Family Support',
  'Recovery & Awareness',
  'Counselling',
  'Community Outreach',
  'Medical Information',
];

export interface AdminFaqCategoryView {
  id: string;
  name: string;
  slug: string;
  displayOrder: number;
  faqCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminFaqView {
  id: string;
  categoryId: string;
  category: {
    id: string;
    name: string;
    slug: string;
  };
  question: string;
  answer: string;
  displayOrder: number;
  status: ContentStatus;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FaqFilterParams {
  page?: number;
  limit?: number;
  categoryId?: string;
  status?: ContentStatus | '';
  search?: string;
}

