import { ApiProperty } from '@nestjs/swagger';
import { z } from 'zod';

export const WEBSITE_SETTING_KEYS = [
  'site_identity',
  'contact_info',
  'social_links',
  'seo_defaults',
  'donation_info',
  'announcement_banner',
  'site_availability',
] as const;

export type WebsiteSettingKey = (typeof WEBSITE_SETTING_KEYS)[number];

const safeHttpOrEmptyUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((val) => val === '' || /^https?:\/\/.+/i.test(val), {
    message: 'Must be empty or a valid http(s) URL.',
  });

const nullableHttpUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((val) => /^https?:\/\/.+/i.test(val), {
    message: 'Must be a valid http(s) URL.',
  })
  .nullable();

const safeHrefOrPathNullableSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine((val) => val.startsWith('/') || /^https?:\/\/.+/i.test(val), {
    message: 'Must be a relative path starting with / or an http(s) URL.',
  })
  .nullable();

const nullableAuthorityNameSchema = z.preprocess((val) => {
  if (typeof val !== 'string') return val === undefined ? undefined : null;
  const trimmed = val.trim();
  return trimmed.length === 0 ? null : trimmed;
}, z.string().max(160).nullable().optional());

export const siteIdentitySchema = z.object({
  name: z.string().trim().min(1).max(160),
  tagline: z.string().trim().min(1).max(240),
  establishedYear: z.coerce.number().int().min(1900).max(2100),
  logoMediaId: z.uuid().nullable(),
  faviconMediaId: z.uuid().nullable(),
  authorityName: nullableAuthorityNameSchema,
  authorityDesignation: nullableAuthorityNameSchema,
  authoritySignatureMediaId: z.uuid().nullable().optional(),
  backgroundImageMediaId: z.uuid().nullable().optional(),
  backgroundImageDesktopMediaId: z.uuid().nullable().optional(),
  backgroundImageMobileMediaId: z.uuid().nullable().optional(),
  backgroundOpacity: z.coerce.number().int().min(5).max(60).optional(),
  documentWatermarkMediaId: z.uuid().nullable().optional(),
  documentWatermarkOpacity: z.coerce.number().int().min(0).max(30).optional(),
});

export const contactInfoSchema = z.object({
  address: z.string().trim().min(1).max(400),
  city: z.string().trim().min(1).max(100),
  district: z.string().trim().min(1).max(100),
  state: z.string().trim().min(1).max(100),
  phones: z.array(z.string().trim().min(1).max(50)).min(1).max(10),
  whatsappNumber: z.string().trim().min(1).max(80),
  email: z.string().trim().min(1).max(255),
  officeHours: z.string().trim().min(1).max(200),
  googleMapsEmbedUrl: safeHttpOrEmptyUrlSchema,
  googleMapsLink: safeHttpOrEmptyUrlSchema,
});

export const socialLinksSchema = z.object({
  facebook: nullableHttpUrlSchema,
  instagram: nullableHttpUrlSchema,
  youtube: nullableHttpUrlSchema,
  linkedin: nullableHttpUrlSchema,
});

export const seoDefaultsSchema = z.object({
  defaultTitle: z.string().trim().min(1).max(160),
  titleTemplate: z.string().trim().min(1).max(120),
  defaultDescription: z.string().trim().min(1).max(320),
  ogImageMediaId: z.uuid().nullable(),
});

const bankDetailsSchema = z.object({
  accountName: z.string().trim().min(1).max(160),
  accountNumber: z.string().trim().min(4).max(60),
  ifscCode: z.string().trim().min(4).max(30),
  bankName: z.string().trim().min(1).max(160),
  branch: z.string().trim().min(1).max(160).optional(),
  upiId: z.string().trim().min(3).max(120).optional(),
  upiQrMediaId: z.uuid().nullable().optional(),
});

export const donationInfoSchema = z
  .object({
    enabled: z.boolean(),
    introText: z.string().trim().min(1).max(2000),
    bankDetailsAuthorized: z.boolean(),
    bankDetails: bankDetailsSchema.nullable(),
  })
  .refine((data) => data.bankDetailsAuthorized || data.bankDetails === null, {
    message: 'bankDetails must be null unless bankDetailsAuthorized is true.',
    path: ['bankDetails'],
  })
  .refine((data) => !data.bankDetailsAuthorized || data.bankDetails !== null, {
    message:
      'bankDetails are required when bankDetailsAuthorized is set to true.',
    path: ['bankDetails'],
  });

export const announcementBannerSchema = z.object({
  enabled: z.boolean(),
  text: z.string().trim().max(500),
  ctaLabel: z.string().trim().min(1).max(80).nullable(),
  ctaUrl: safeHrefOrPathNullableSchema,
  backgroundImageMediaId: z.uuid().nullable().optional(),
  backgroundImageOpacity: z.coerce.number().int().min(0).max(60).optional(),
});

const nullableShortTextSchema = z.preprocess((val) => {
  if (typeof val !== 'string') return val === undefined ? undefined : null;
  const trimmed = val.trim();
  return trimmed.length === 0 ? null : trimmed;
}, z.string().max(160).nullable().optional());

export const siteAvailabilitySchema = z.object({
  maintenanceMode: z.boolean(),
  title: z.string().trim().min(1).max(160),
  message: z.string().trim().max(1000),
  expectedBack: nullableShortTextSchema,
});

export type SiteIdentitySetting = z.infer<typeof siteIdentitySchema>;
export type ContactInfoSetting = z.infer<typeof contactInfoSchema>;
export type SocialLinksSetting = z.infer<typeof socialLinksSchema>;
export type SeoDefaultsSetting = z.infer<typeof seoDefaultsSchema>;
export type DonationInfoSetting = z.infer<typeof donationInfoSchema>;
export type AnnouncementBannerSetting = z.infer<
  typeof announcementBannerSchema
>;
export type SiteAvailabilitySetting = z.infer<typeof siteAvailabilitySchema>;

export const SETTING_SCHEMA_MAP: Record<WebsiteSettingKey, z.ZodType> = {
  site_identity: siteIdentitySchema,
  contact_info: contactInfoSchema,
  social_links: socialLinksSchema,
  seo_defaults: seoDefaultsSchema,
  donation_info: donationInfoSchema,
  announcement_banner: announcementBannerSchema,
  site_availability: siteAvailabilitySchema,
};

export function isWebsiteSettingKey(value: string): value is WebsiteSettingKey {
  return (WEBSITE_SETTING_KEYS as readonly string[]).includes(value);
}

export interface AdminWebsiteSettingView {
  id: string;
  key: string;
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
    backgroundImageFocus: PublicMediaFocusView;
    backgroundImageDesktopMediaId: string | null;
    backgroundImageDesktopUrl: string | null;
    backgroundImageDesktopFocus: PublicMediaFocusView;
    backgroundImageMobileMediaId: string | null;
    backgroundImageMobileUrl: string | null;
    backgroundImageMobileFocus: PublicMediaFocusView;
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
  donation_info: DonationInfoSetting & {
    bankDetails:
      | (NonNullable<DonationInfoSetting['bankDetails']> & {
          upiQrImageUrl?: string | null;
        })
      | null;
  };
  announcement_banner: AnnouncementBannerSetting & {
    backgroundImageUrl: string | null;
    backgroundImageFocus: PublicMediaFocusView;
  };
  site_availability?: SiteAvailabilitySetting;
}

export interface PublicMediaFocusView {
  focusX: number;
  focusY: number;
  zoom: number;
}

export class UpdateSettingSwaggerDto {
  @ApiProperty({
    description:
      'Updated JSON fields for the target setting key (partial or full key payload matching Section 4.3D).',
    example: {
      address: 'Santiniketan Road, Bolpur, Birbhum, West Bengal 731204',
      officeHours: 'Mon–Sat, 9:00 AM – 6:00 PM',
    },
  })
  valueJson!: Record<string, unknown>;
}
