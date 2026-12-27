export type ContentStatus = "DRAFT" | "PUBLISHED" | "UNPUBLISHED";

export type EnquiryCategory =
  | "ADMISSION"
  | "COUNSELLING"
  | "GENERAL"
  | "DONATION"
  | "VOLUNTEER";

export type ContactMethod = "PHONE" | "WHATSAPP" | "EMAIL";

export type GalleryCategory =
  | "ACTIVITIES"
  | "AWARENESS"
  | "EVENTS"
  | "CELEBRATIONS"
  | "INFRASTRUCTURE";

export type GalleryMediaType = "IMAGE" | "VIDEO_EMBED";

export type AnnouncementType =
  | "NOTICE"
  | "EVENT"
  | "AWARENESS_PROGRAMME"
  | "UPDATE";

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiSuccessEnvelope<T> {
  success: true;
  data: T;
  meta?: PaginationMeta;
}

export interface ValidationIssueDetail {
  field: string;
  message: string;
}

export interface ApiErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string;
    details?: ValidationIssueDetail[];
  };
}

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
  isPreview?: boolean;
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

export interface PublicStaffMemberView {
  id: string;
  fullName: string;
  designation: string;
  qualifications: string | null;
  qualificationsVerified: boolean;
  bio: string;
  photoMedia: ActiveMediaRefView | null;
  displayOrder: number;
}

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

export interface PublicTestimonialView {
  id: string;
  authorDisplayName: string;
  relationLabel: string | null;
  quote: string;
  displayOrder: number;
  publishedAt: string | null;
}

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

export interface PublicFaqItemView {
  id: string;
  question: string;
  answer: string;
  displayOrder: number;
}

export interface PublicFaqCategoryGroupView {
  id: string;
  name: string;
  slug: string;
  displayOrder: number;
  faqs: PublicFaqItemView[];
}

export interface CreateEnquiryPayload {
  enquirerName: string;
  relationship: string;
  phone: string;
  email?: string;
  preferredContactMethod: ContactMethod;
  category: EnquiryCategory;
  message: string;
  consentGiven: true;
  sourcePage?: string;
  website?: string;
}

export interface PublicEnquiryReceipt {
  referenceCode: string;
  submittedAt: string;
  message: string;
}

export type { PublicSettingsPayload } from "@/types/settings";
