export interface PublicSiteIdentity {
  name: string;
  tagline: string;
  establishedYear: number;
  logoMediaId: string | null;
  faviconMediaId: string | null;
  logoUrl: string | null;
  faviconUrl: string | null;
  backgroundImageMediaId?: string | null;
  backgroundImageUrl?: string | null;
  backgroundImageFocus?: PublicMediaFocus | null;
  backgroundImageDesktopMediaId?: string | null;
  backgroundImageDesktopUrl?: string | null;
  backgroundImageDesktopFocus?: PublicMediaFocus | null;
  backgroundImageMobileMediaId?: string | null;
  backgroundImageMobileUrl?: string | null;
  backgroundImageMobileFocus?: PublicMediaFocus | null;
  backgroundOpacity?: number;
}

export interface PublicMediaFocus {
  focusX: number;
  focusY: number;
  zoom: number;
}

export interface PublicContactInfo {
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

export interface PublicSocialLinks {
  facebook: string | null;
  instagram: string | null;
  youtube: string | null;
  linkedin: string | null;
}

export interface PublicSeoDefaults {
  defaultTitle: string;
  titleTemplate: string;
  defaultDescription: string;
  ogImageMediaId: string | null;
  ogImageUrl: string | null;
}

export interface PublicDonationBankDetails {
  accountName: string;
  accountNumber: string;
  ifscCode: string;
  bankName: string;
  branch?: string;
  upiId?: string;
  upiQrMediaId?: string | null;
  upiQrImageUrl?: string | null;
}

export interface PublicDonationInfo {
  enabled: boolean;
  introText: string;
  bankDetailsAuthorized: boolean;
  bankDetails: PublicDonationBankDetails | null;
}

export interface PublicAnnouncementBanner {
  enabled: boolean;
  text: string;
  ctaLabel: string | null;
  ctaUrl: string | null;
  backgroundImageMediaId?: string | null;
  backgroundImageUrl?: string | null;
  backgroundImageFocus?: PublicMediaFocus | null;
  backgroundImageOpacity?: number;
}

export interface PublicSiteAvailability {
  maintenanceMode: boolean;
  title: string;
  message: string;
  expectedBack?: string | null;
}

export interface PublicSettingsPayload {
  site_identity: PublicSiteIdentity;
  contact_info: PublicContactInfo;
  social_links: PublicSocialLinks;
  seo_defaults: PublicSeoDefaults;
  donation_info: PublicDonationInfo;
  announcement_banner: PublicAnnouncementBanner;
  site_availability?: PublicSiteAvailability;
}
