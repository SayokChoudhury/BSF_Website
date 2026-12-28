export type WebsiteSettingKey =
  | 'site_identity'
  | 'contact_info'
  | 'social_links'
  | 'seo_defaults'
  | 'donation_info'
  | 'announcement_banner'
  | 'site_availability';

export interface SiteIdentitySetting {
  name: string;
  tagline: string;
  establishedYear: number;
  logoMediaId: string | null;
  faviconMediaId: string | null;
  authorityName?: string | null;
  authorityDesignation?: string | null;
  authoritySignatureMediaId?: string | null;
  backgroundImageMediaId?: string | null;
  backgroundImageDesktopMediaId?: string | null;
  backgroundImageMobileMediaId?: string | null;
  backgroundOpacity?: number;
  documentWatermarkMediaId?: string | null;
  documentWatermarkOpacity?: number;
}

export interface ContactInfoSetting {
  address: string;
  city: string;
  district: string;
  state: string;
  phones: string[];
  whatsappNumber: string;
  email: string;
  officeHours: string;
  googleMapsEmbedUrl: string;
  googleMapsLink: string;
}

export interface SocialLinksSetting {
  facebook: string | null;
  instagram: string | null;
  youtube: string | null;
  linkedin: string | null;
}

export interface SeoDefaultsSetting {
  defaultTitle: string;
  titleTemplate: string;
  defaultDescription: string;
  ogImageMediaId: string | null;
}

export interface DonationBankDetails {
  accountName: string;
  accountNumber: string;
  ifscCode: string;
  bankName: string;
  branch?: string;
  upiId?: string;
  upiQrMediaId?: string | null;
  upiQrImageUrl?: string | null;
}

export interface DonationInfoSetting {
  enabled: boolean;
  introText: string;
  bankDetailsAuthorized: boolean;
  bankDetails: DonationBankDetails | null;
}

export interface AnnouncementBannerSetting {
  enabled: boolean;
  text: string;
  ctaLabel: string | null;
  ctaUrl: string | null;
  backgroundImageMediaId?: string | null;
  backgroundImageOpacity?: number;
}

export interface SiteAvailabilitySetting {
  maintenanceMode: boolean;
  title: string;
  message: string;
  expectedBack?: string | null;
}

export interface AdminWebsiteSettingView {
  id: string;
  key: WebsiteSettingKey | string;
  valueJson: Record<string, unknown>;
  updatedById: string | null;
  updatedAt: string;
}

export interface PublicSettingsPayload {
  site_identity: SiteIdentitySetting & {
    logoUrl: string | null;
    faviconUrl: string | null;
    authorityName?: string | null;
    authorityDesignation?: string | null;
    authoritySignatureMediaId?: string | null;
    authoritySignatureUrl?: string | null;
    backgroundImageMediaId?: string | null;
    backgroundImageUrl?: string | null;
    backgroundImageDesktopMediaId?: string | null;
    backgroundImageDesktopUrl?: string | null;
    backgroundImageMobileMediaId?: string | null;
    backgroundImageMobileUrl?: string | null;
    backgroundOpacity?: number;
    documentWatermarkMediaId?: string | null;
    documentWatermarkUrl?: string | null;
    documentWatermarkOpacity?: number;
  };
  contact_info: ContactInfoSetting;
  social_links: SocialLinksSetting;
  seo_defaults: SeoDefaultsSetting & {
    ogImageUrl: string | null;
  };
  donation_info: DonationInfoSetting;
  announcement_banner: AnnouncementBannerSetting & {
    backgroundImageUrl?: string | null;
  };
  site_availability?: SiteAvailabilitySetting;
}

export interface AdminUserSummaryView {
  id: string;
  email: string;
  fullName: string;
  isActive: boolean;
  failedLoginAttempts: number;
  lockedUntil: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  roles: string[];
}

export interface RolePermissionItem {
  id: string;
  code: string;
  module: string;
  description: string | null;
}

export interface RoleWithPermissionsView {
  id: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: RolePermissionItem[];
}

export interface UsersFilterParams {
  page?: number;
  limit?: number;
  search?: string;
  isActive?: '' | 'true' | 'false';
  role?: string;
}

export interface CreateAdminUserPayload {
  email: string;
  fullName: string;
  password: string;
  roleNames: string[];
  isActive: boolean;
}

export interface UpdateAdminUserPayload {
  fullName?: string;
  isActive?: boolean;
  unlockAccount?: boolean;
}

export interface AuditLogEntryView {
  id: string;
  actorId: string | null;
  actorEmail: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  metadataJson: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface AuditLogFilterParams {
  page?: number;
  limit?: number;
  actorId?: string;
  action?: string;
  resourceType?: string;
  from?: string;
  to?: string;
}
