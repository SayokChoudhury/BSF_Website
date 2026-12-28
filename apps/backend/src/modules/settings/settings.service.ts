import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { RevalidationService } from '../../infrastructure/revalidation/revalidation.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import { ZodValidationException } from '../../common/pipes/zod-validation.pipe.js';
import {
  type AdminWebsiteSettingView,
  type AnnouncementBannerSetting,
  type ContactInfoSetting,
  type DonationInfoSetting,
  isWebsiteSettingKey,
  type PublicSettingsPayload,
  type PublicMediaFocusView,
  type SeoDefaultsSetting,
  SETTING_SCHEMA_MAP,
  type SiteAvailabilitySetting,
  type SiteIdentitySetting,
  type SocialLinksSetting,
  WEBSITE_SETTING_KEYS,
  type WebsiteSettingKey,
} from './settings.schemas.js';

const DEFAULT_PUBLIC_SETTINGS: PublicSettingsPayload = {
  site_identity: {
    name: 'Bolpur Shanti Foundation',
    tagline: 'De-addiction and Rehabilitation Centre',
    establishedYear: 2018,
    logoMediaId: null,
    faviconMediaId: null,
    authorityName: null,
    authorityDesignation: null,
    authoritySignatureMediaId: null,
    backgroundImageMediaId: null,
    backgroundImageDesktopMediaId: null,
    backgroundImageMobileMediaId: null,
    backgroundOpacity: 12,
    documentWatermarkMediaId: null,
    documentWatermarkOpacity: 8,
    logoUrl: null,
    faviconUrl: null,
    authoritySignatureUrl: null,
    backgroundImageUrl: null,
    backgroundImageFocus: { focusX: 50, focusY: 50, zoom: 1 },
    backgroundImageDesktopUrl: null,
    backgroundImageDesktopFocus: { focusX: 50, focusY: 50, zoom: 1 },
    backgroundImageMobileUrl: null,
    backgroundImageMobileFocus: { focusX: 50, focusY: 50, zoom: 1 },
    documentWatermarkUrl: null,
  },
  contact_info: {
    address:
      'Kalikapur Bus Stand, Bolpur Palitpur Road, Kalikapur, West Bengal 731204',
    city: 'Bolpur',
    district: 'Birbhum',
    state: 'West Bengal',
    phones: ['[PLACEHOLDER: Official office telephone]'],
    whatsappNumber: '[PLACEHOLDER: Official WhatsApp number]',
    email: '[PLACEHOLDER: Official contact email]',
    officeHours: '[PLACEHOLDER: Verified office hours]',
    googleMapsEmbedUrl:
      'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3654.310120557326!2d87.71118007518461!3d23.66486517872858!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x39f9c3334eabb141%3A0x456045241e5031f1!2sBolpur%20Shanti%20Foundation!5e0!3m2!1sen!2sin!4v1798196181078!5m2!1sen!2sin',
    googleMapsLink: 'https://maps.app.goo.gl/Hx8QxezjzisvRviJ6',
  },
  social_links: {
    facebook: 'https://tinyurl.com/bsf-facebook',
    instagram: null,
    youtube: 'https://tinyurl.com/bsf-youtube',
    linkedin: null,
  },
  seo_defaults: {
    defaultTitle:
      'Bolpur Shanti Foundation | De-addiction & Rehabilitation Centre',
    titleTemplate: '%s | Bolpur Shanti Foundation',
    defaultDescription:
      'Bolpur Shanti Foundation (Estd. 2018) supports individuals and families in Bolpur, Birbhum, West Bengal.',
    ogImageMediaId: null,
    ogImageUrl: null,
  },
  donation_info: {
    enabled: true,
    introText:
      '[PLACEHOLDER: Verified information on how individuals and institutions can support Bolpur Shanti Foundation.]',
    bankDetailsAuthorized: false,
    bankDetails: null,
  },
  announcement_banner: {
    enabled: false,
    text: '',
    ctaLabel: null,
    ctaUrl: null,
    backgroundImageMediaId: null,
    backgroundImageOpacity: 25,
    backgroundImageUrl: null,
    backgroundImageFocus: { focusX: 50, focusY: 50, zoom: 1 },
  },
  site_availability: {
    maintenanceMode: false,
    title: 'Website Temporarily Under Maintenance',
    message:
      'We are currently performing brief updates to serve you better. Our rehabilitation centre in Bolpur remains open and reachable by phone or email.',
    expectedBack: null,
  },
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeSiteIdentityValue(value: unknown): Record<string, unknown> {
  const normalized = isPlainRecord(value) ? { ...value } : {};
  if (
    !Object.hasOwn(normalized, 'authorityName') &&
    Object.hasOwn(normalized, 'chairmanName')
  ) {
    normalized.authorityName = normalized.chairmanName;
  }
  if (
    !Object.hasOwn(normalized, 'authorityDesignation') &&
    Object.hasOwn(normalized, 'chairmanDesignation')
  ) {
    normalized.authorityDesignation = normalized.chairmanDesignation;
  }
  if (
    !Object.hasOwn(normalized, 'authoritySignatureMediaId') &&
    Object.hasOwn(normalized, 'chairmanSignatureMediaId')
  ) {
    normalized.authoritySignatureMediaId = normalized.chairmanSignatureMediaId;
  }
  delete normalized.chairmanName;
  delete normalized.chairmanDesignation;
  delete normalized.chairmanSignatureMediaId;
  return normalized;
}

function collectMediaIds(
  siteIdentity: SiteIdentitySetting,
  seoDefaults: SeoDefaultsSetting,
  donationInfo: DonationInfoSetting,
  announcementBanner: AnnouncementBannerSetting,
): string[] {
  return [
    siteIdentity.logoMediaId,
    siteIdentity.faviconMediaId,
    siteIdentity.authoritySignatureMediaId ?? null,
    siteIdentity.backgroundImageMediaId ?? null,
    siteIdentity.backgroundImageDesktopMediaId ?? null,
    siteIdentity.backgroundImageMobileMediaId ?? null,
    siteIdentity.documentWatermarkMediaId ?? null,
    seoDefaults.ogImageMediaId,
    donationInfo.bankDetailsAuthorized
      ? (donationInfo.bankDetails?.upiQrMediaId ?? null)
      : null,
    announcementBanner.backgroundImageMediaId ?? null,
  ].filter((id): id is string => typeof id === 'string' && id.length > 0);
}

/**
 * Reads public foundation configuration and manages validated admin updates
 * with audit logging and Next.js cache tag revalidation.
 */
@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
    private readonly revalidation: RevalidationService,
  ) {}

  async getPublicSettings(): Promise<PublicSettingsPayload> {
    const rows = await this.prisma.websiteSetting.findMany({
      where: {
        key: { in: [...WEBSITE_SETTING_KEYS] },
      },
      select: {
        key: true,
        valueJson: true,
      },
    });

    const rowMap = new Map<string, Record<string, unknown>>();
    for (const row of rows) {
      if (isPlainRecord(row.valueJson)) {
        rowMap.set(row.key, row.valueJson);
      }
    }

    const siteIdentity = {
      ...DEFAULT_PUBLIC_SETTINGS.site_identity,
      ...normalizeSiteIdentityValue(rowMap.get('site_identity')),
    } as SiteIdentitySetting;
    const contactInfo = {
      ...DEFAULT_PUBLIC_SETTINGS.contact_info,
      ...rowMap.get('contact_info'),
    } as ContactInfoSetting;
    const socialLinks = {
      ...DEFAULT_PUBLIC_SETTINGS.social_links,
      ...rowMap.get('social_links'),
    } as SocialLinksSetting;
    const seoDefaults = {
      ...DEFAULT_PUBLIC_SETTINGS.seo_defaults,
      ...rowMap.get('seo_defaults'),
    } as SeoDefaultsSetting;
    const rawDonation = {
      ...DEFAULT_PUBLIC_SETTINGS.donation_info,
      ...rowMap.get('donation_info'),
    } as DonationInfoSetting;
    const donationInfo: DonationInfoSetting = {
      ...rawDonation,
      bankDetails: rawDonation.bankDetailsAuthorized
        ? rawDonation.bankDetails
        : null,
    };
    const announcementBanner = {
      ...DEFAULT_PUBLIC_SETTINGS.announcement_banner,
      ...rowMap.get('announcement_banner'),
    } as AnnouncementBannerSetting;
    const siteAvailability = {
      ...DEFAULT_PUBLIC_SETTINGS.site_availability!,
      ...rowMap.get('site_availability'),
    } as SiteAvailabilitySetting;

    const mediaIds = collectMediaIds(
      siteIdentity,
      seoDefaults,
      donationInfo,
      announcementBanner,
    );
    const mediaById = new Map<
      string,
      { publicUrl: string; focusX: number; focusY: number; zoom: number }
    >();
    if (mediaIds.length > 0) {
      const assets = await this.prisma.mediaAsset.findMany({
        where: { id: { in: mediaIds }, deletedAt: null },
        select: { id: true, publicUrl: true, focusX: true, focusY: true, zoom: true },
      });
      for (const asset of assets) {
        mediaById.set(asset.id, asset);
      }
    }

    const mediaUrl = (id: string | null | undefined) =>
      id ? (mediaById.get(id)?.publicUrl ?? null) : null;
    const mediaFocus = (id: string | null | undefined): PublicMediaFocusView => {
      const asset = id ? mediaById.get(id) : undefined;
      return asset
        ? { focusX: asset.focusX, focusY: asset.focusY, zoom: asset.zoom }
        : { focusX: 50, focusY: 50, zoom: 1 };
    };

    const resolvedDonationBankDetails =
      donationInfo.bankDetailsAuthorized && donationInfo.bankDetails
        ? {
            ...donationInfo.bankDetails,
            upiQrMediaId: donationInfo.bankDetails.upiQrMediaId ?? null,
            upiQrImageUrl: mediaUrl(donationInfo.bankDetails.upiQrMediaId),
          }
        : null;

    return {
      site_identity: {
        ...siteIdentity,
        authorityName: siteIdentity.authorityName ?? null,
        authorityDesignation: siteIdentity.authorityDesignation ?? null,
        authoritySignatureMediaId:
          siteIdentity.authoritySignatureMediaId ?? null,
        logoUrl: mediaUrl(siteIdentity.logoMediaId),
        faviconUrl: mediaUrl(siteIdentity.faviconMediaId),
        authoritySignatureUrl: siteIdentity.authoritySignatureMediaId
          ? mediaUrl(siteIdentity.authoritySignatureMediaId)
          : null,
        backgroundImageMediaId: siteIdentity.backgroundImageMediaId ?? null,
        backgroundImageUrl: mediaUrl(siteIdentity.backgroundImageMediaId),
        backgroundImageFocus: mediaFocus(siteIdentity.backgroundImageMediaId),
        backgroundImageDesktopMediaId:
          siteIdentity.backgroundImageDesktopMediaId ?? null,
        backgroundImageDesktopUrl: siteIdentity.backgroundImageDesktopMediaId
          ? mediaUrl(siteIdentity.backgroundImageDesktopMediaId)
          : siteIdentity.backgroundImageMediaId
            ? mediaUrl(siteIdentity.backgroundImageMediaId)
            : null,
        backgroundImageDesktopFocus: mediaFocus(
          siteIdentity.backgroundImageDesktopMediaId ??
            siteIdentity.backgroundImageMediaId,
        ),
        backgroundImageMobileMediaId:
          siteIdentity.backgroundImageMobileMediaId ?? null,
        backgroundImageMobileUrl: siteIdentity.backgroundImageMobileMediaId
          ? mediaUrl(siteIdentity.backgroundImageMobileMediaId)
          : null,
        backgroundImageMobileFocus: mediaFocus(
          siteIdentity.backgroundImageMobileMediaId ??
            siteIdentity.backgroundImageDesktopMediaId ??
            siteIdentity.backgroundImageMediaId,
        ),
        backgroundOpacity: siteIdentity.backgroundOpacity ?? 12,
        documentWatermarkMediaId:
          siteIdentity.documentWatermarkMediaId ?? null,
        documentWatermarkUrl: mediaUrl(siteIdentity.documentWatermarkMediaId),
        documentWatermarkOpacity: Math.min(
          60,
          Math.max(0, siteIdentity.documentWatermarkOpacity ?? 8),
        ),
      },
      contact_info: contactInfo,
      social_links: socialLinks,
      seo_defaults: {
        ...seoDefaults,
        ogImageUrl: seoDefaults.ogImageMediaId
          ? mediaUrl(seoDefaults.ogImageMediaId)
          : null,
      },
      donation_info: {
        ...donationInfo,
        bankDetails: resolvedDonationBankDetails,
      },
      announcement_banner: {
        ...announcementBanner,
        backgroundImageMediaId:
          announcementBanner.backgroundImageMediaId ?? null,
        backgroundImageOpacity:
          typeof announcementBanner.backgroundImageOpacity === 'number' &&
          Number.isFinite(announcementBanner.backgroundImageOpacity)
            ? Math.min(
                60,
                Math.max(0, announcementBanner.backgroundImageOpacity),
              )
            : 25,
        backgroundImageUrl: announcementBanner.backgroundImageMediaId
          ? mediaUrl(announcementBanner.backgroundImageMediaId)
          : null,
        backgroundImageFocus: mediaFocus(
          announcementBanner.backgroundImageMediaId,
        ),
      },
      site_availability: {
        maintenanceMode: Boolean(siteAvailability.maintenanceMode),
        title: siteAvailability.title,
        message: siteAvailability.message,
        expectedBack: siteAvailability.expectedBack ?? null,
      },
    };
  }

  async listAdminSettings(): Promise<AdminWebsiteSettingView[]> {
    const rows = await this.prisma.websiteSetting.findMany({
      orderBy: { key: 'asc' },
    });

    return rows.map((row) => ({
      id: row.id,
      key: row.key,
      valueJson: isPlainRecord(row.valueJson) ? row.valueJson : {},
      updatedById: row.updatedById,
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async updateSetting(
    rawKey: string,
    payload: unknown,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminWebsiteSettingView> {
    if (!isWebsiteSettingKey(rawKey)) {
      throw new NotFoundException(`Unknown website setting key: "${rawKey}".`);
    }

    if (
      rawKey === 'site_availability' &&
      !actor.roles.includes('SUPER_ADMIN')
    ) {
      throw new ForbiddenException(
        'Only SUPER_ADMIN can change Website Availability (Maintenance Mode).',
      );
    }

    if (!isPlainRecord(payload) || Object.keys(payload).length === 0) {
      throw new ZodValidationException([
        { field: 'body', message: 'Provide a non-empty JSON settings object.' },
      ]);
    }

    const existing = await this.prisma.websiteSetting.findUnique({
      where: { key: rawKey },
    });

    const baseValue = this.resolveBaseValue(rawKey, existing?.valueJson);
    const allowedFields = new Set(Object.keys(baseValue));
    const unknownKeys = Object.keys(payload).filter(
      (key) => !allowedFields.has(key),
    );
    if (unknownKeys.length > 0) {
      throw new ZodValidationException(
        unknownKeys.map((field) => ({
          field,
          message: `Unknown field "${field}" for setting key "${rawKey}".`,
        })),
      );
    }

    const mergedCandidate = {
      ...baseValue,
      ...payload,
    };

    const schema = SETTING_SCHEMA_MAP[rawKey];
    const parsed = schema.safeParse(mergedCandidate);
    if (!parsed.success) {
      throw new ZodValidationException(
        parsed.error.issues.map((issue) => ({
          field: issue.path.join('.') || 'body',
          message: issue.message,
        })),
      );
    }

    const validatedValue = parsed.data as Record<string, unknown>;
    await this.assertReferencedMediaExist(rawKey, validatedValue);

    const saved = await this.prisma.websiteSetting.upsert({
      where: { key: rawKey },
      update: {
        valueJson: validatedValue as Prisma.InputJsonValue,
        updatedById: actor.id,
      },
      create: {
        key: rawKey,
        valueJson: validatedValue as Prisma.InputJsonValue,
        updatedById: actor.id,
      },
    });

    const previousMaintenanceMode =
      rawKey === 'site_availability'
        ? Boolean(baseValue.maintenanceMode)
        : undefined;
    const nextMaintenanceMode =
      rawKey === 'site_availability'
        ? Boolean(validatedValue.maintenanceMode)
        : undefined;
    const maintenanceModeChanged =
      rawKey === 'site_availability' &&
      previousMaintenanceMode !== nextMaintenanceMode;

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: maintenanceModeChanged
        ? 'WEBSITE_MAINTENANCE_MODE_TOGGLED'
        : 'WEBSITE_SETTING_UPDATED',
      resourceType: 'WEBSITE_SETTING',
      resourceId: saved.id,
      metadata: {
        key: saved.key,
        updatedFields: Object.keys(payload),
        ...(rawKey === 'site_availability'
          ? { maintenanceMode: nextMaintenanceMode }
          : {}),
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['settings']);

    return {
      id: saved.id,
      key: saved.key,
      valueJson: isPlainRecord(saved.valueJson) ? saved.valueJson : {},
      updatedById: saved.updatedById,
      updatedAt: saved.updatedAt.toISOString(),
    };
  }

  private resolveBaseValue(
    key: WebsiteSettingKey,
    existingJson: unknown,
  ): Record<string, unknown> {
    const defaults = DEFAULT_PUBLIC_SETTINGS[key] as unknown as Record<
      string,
      unknown
    >;
    const cleanedDefaults: Record<string, unknown> = { ...defaults };
    delete cleanedDefaults.logoUrl;
    delete cleanedDefaults.faviconUrl;
    delete cleanedDefaults.authoritySignatureUrl;
    delete cleanedDefaults.ogImageUrl;
    delete cleanedDefaults.backgroundImageUrl;
    delete cleanedDefaults.backgroundImageDesktopUrl;
    delete cleanedDefaults.backgroundImageMobileUrl;
    delete cleanedDefaults.documentWatermarkUrl;

    if (isPlainRecord(existingJson)) {
      const existingValue =
        key === 'site_identity'
          ? normalizeSiteIdentityValue(existingJson)
          : existingJson;
      return { ...cleanedDefaults, ...existingValue };
    }
    return cleanedDefaults;
  }

  private async assertReferencedMediaExist(
    key: WebsiteSettingKey,
    valueJson: Record<string, unknown>,
  ): Promise<void> {
    if (
      key !== 'site_identity' &&
      key !== 'seo_defaults' &&
      key !== 'donation_info' &&
      key !== 'announcement_banner'
    ) {
      return;
    }

    const candidateIds =
      key === 'donation_info'
        ? (() => {
            const bank = isPlainRecord(valueJson.bankDetails)
              ? valueJson.bankDetails
              : null;
            const qrId = bank?.upiQrMediaId;
            return typeof qrId === 'string' && qrId.length > 0 ? [qrId] : [];
          })()
        : [
            'logoMediaId',
            'faviconMediaId',
            'authoritySignatureMediaId',
            'ogImageMediaId',
            'backgroundImageMediaId',
            'backgroundImageDesktopMediaId',
            'backgroundImageMobileMediaId',
            'documentWatermarkMediaId',
          ]
            .map((field) => valueJson[field])
            .filter(
              (id): id is string => typeof id === 'string' && id.length > 0,
            );

    if (candidateIds.length === 0) {
      return;
    }

    const existingAssets = await this.prisma.mediaAsset.findMany({
      where: { id: { in: candidateIds }, deletedAt: null },
      select: { id: true, width: true, height: true },
    });
    const found = new Set(existingAssets.map((a) => a.id));
    const missing = candidateIds.filter((id) => !found.has(id));
    if (missing.length > 0) {
      throw new BadRequestException(
        `Referenced media asset ID(s) not found: ${missing.join(', ')}`,
      );
    }

    if (key === 'site_identity') {
      const checkBackgroundAsset = (
        fieldValue: unknown,
        options: {
          label: string;
          minWidth: number;
          minHeight: number;
          orientation?: 'landscape' | 'portrait';
          recommended: string;
        },
      ) => {
        if (typeof fieldValue !== 'string' || fieldValue.length === 0) {
          return;
        }
        const asset = existingAssets.find((a) => a.id === fieldValue);
        if (
          !asset ||
          typeof asset.width !== 'number' ||
          typeof asset.height !== 'number'
        ) {
          return;
        }
        if (
          options.orientation === 'landscape' &&
          asset.width <= asset.height
        ) {
          throw new BadRequestException(
            `Selected ${options.label} (${String(asset.width)}×${String(asset.height)}px) must use landscape orientation.`,
          );
        }
        if (options.orientation === 'portrait' && asset.height <= asset.width) {
          throw new BadRequestException(
            `Selected ${options.label} (${String(asset.width)}×${String(asset.height)}px) must use portrait orientation.`,
          );
        }
        if (
          asset.width < options.minWidth ||
          asset.height < options.minHeight
        ) {
          throw new BadRequestException(
            `Selected ${options.label} resolution (${String(asset.width)}×${String(asset.height)}px) is too low for a full-viewport website background. Upload an image of at least ${String(options.minWidth)}×${String(options.minHeight)}px (recommended ${options.recommended}).`,
          );
        }
      };

      checkBackgroundAsset(valueJson.backgroundImageDesktopMediaId, {
        label: 'desktop background image',
        minWidth: 960,
        minHeight: 540,
        orientation: 'landscape',
        recommended: '1600×900px landscape',
      });
      checkBackgroundAsset(valueJson.backgroundImageMobileMediaId, {
        label: 'mobile background image',
        minWidth: 540,
        minHeight: 960,
        orientation: 'portrait',
        recommended: '1080×1920px portrait',
      });
      if (
        valueJson.backgroundImageMediaId !==
        valueJson.backgroundImageDesktopMediaId
      ) {
        checkBackgroundAsset(valueJson.backgroundImageMediaId, {
          label: 'background image',
          minWidth: 800,
          minHeight: 450,
          recommended: '1600×900px landscape',
        });
      }
    }
  }
}
