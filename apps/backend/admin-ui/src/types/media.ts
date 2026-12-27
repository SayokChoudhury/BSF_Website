export interface MediaAssetView {
  id: string;
  storageKey: string;
  publicUrl: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  focusX: number;
  focusY: number;
  zoom: number;
  altText: string;
  category: string;
  consentVerified: boolean;
  uploadedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MediaFilterParams {
  page?: number;
  limit?: number;
  category?: string;
  search?: string;
  consentVerified?: '' | 'true' | 'false';
}

export const MAX_MEDIA_UPLOAD_BYTES = 5 * 1024 * 1024;
export const ALLOWED_MEDIA_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export const MEDIA_CATEGORY_OPTIONS: ReadonlyArray<{
  value: string;
  label: string;
}> = [
  { value: 'facilities', label: 'Facilities & Campus' },
  { value: 'services', label: 'Services & Programmes' },
  { value: 'staff', label: 'Staff Portraits' },
  { value: 'gallery', label: 'Gallery & Activities' },
  { value: 'announcements', label: 'Announcements & Events' },
  { value: 'blog', label: 'Blog & Awareness' },
  { value: 'backgrounds', label: 'Website Backgrounds — Desktop' },
  { value: 'backgrounds-mobile', label: 'Website Backgrounds — Mobile' },
  { value: 'brand', label: 'Brand & Identity' },
  { value: 'general', label: 'General' },
];

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getMediaCategoryLabel(category: string): string {
  const match = MEDIA_CATEGORY_OPTIONS.find((opt) => opt.value === category);
  return match ? match.label : category;
}

const CATEGORY_ALIAS_MAP: Record<string, string> = {
  branding: 'brand',
  service: 'services',
  announcement: 'announcements',
};

export function normalizeMediaCategory(category?: string): string {
  if (!category) return '';
  const trimmed = category.trim().toLowerCase();
  const mapped = CATEGORY_ALIAS_MAP[trimmed] ?? trimmed;
  return MEDIA_CATEGORY_OPTIONS.some((opt) => opt.value === mapped)
    ? mapped
    : '';
}
