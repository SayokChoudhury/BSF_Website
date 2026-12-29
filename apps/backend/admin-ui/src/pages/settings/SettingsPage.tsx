import * as React from 'react';
import {
  Building2,
  Globe,
  HeartHandshake,
  ImagePlus,
  MapPin,
  Megaphone,
  Plus,
  Power,
  RefreshCw,
  Save,
  Share2,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { MediaPickerModal } from '@/components/media/MediaPickerModal';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  ApiClientError,
  fetchAdminSettings,
  fetchPublicSettings,
  updateAdminSetting,
} from '@/lib/api-client';
import { useAuth } from '@/context/auth-context';
import { notifySiteIdentityUpdated } from '@/components/layout/AdminBrandLogo';
import { cn } from '@/lib/utils';
import { formatAdminTimestamp } from '@/types/cms';
import type {
  AdminWebsiteSettingView,
  AnnouncementBannerSetting,
  ContactInfoSetting,
  DonationBankDetails,
  DonationInfoSetting,
  SeoDefaultsSetting,
  SiteAvailabilitySetting,
  SiteIdentitySetting,
  SocialLinksSetting,
  WebsiteSettingKey,
} from '@/types/governance';
import type { MediaAssetView } from '@/types/media';

const TEXTAREA_CLASSES =
  'w-full rounded-md border border-[#D8E3E1] bg-white px-3 py-2 text-sm text-[#1A2423] placeholder:text-[#7A8C89] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

interface TabDefinition {
  key: WebsiteSettingKey;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

const SETTINGS_TABS: readonly TabDefinition[] = [
  {
    key: 'site_identity',
    label: 'Identity & Logo',
    description:
      'Foundation name, tagline, establishment year, brand logo, and browser favicon.',
    icon: Building2,
  },
  {
    key: 'contact_info',
    label: 'Bolpur Contact & Map',
    description:
      'Verified campus address, phone numbers, WhatsApp, email, office hours, and Google Maps links.',
    icon: MapPin,
  },
  {
    key: 'social_links',
    label: 'Social Links',
    description:
      'Official public social media URLs displayed in the website footer and contact views.',
    icon: Share2,
  },
  {
    key: 'seo_defaults',
    label: 'SEO Defaults',
    description:
      'Default document title, title template, meta description, and Open Graph share image.',
    icon: Globe,
  },
  {
    key: 'donation_info',
    label: 'Donation Display',
    description:
      'Support introduction text and strictly gated bank transfer details visibility.',
    icon: HeartHandshake,
  },
  {
    key: 'announcement_banner',
    label: 'Announcement Banner',
    description:
      'Site-wide top notice bar on the public website with optional call-to-action link.',
    icon: Megaphone,
  },
  {
    key: 'site_availability',
    label: 'Website ON / OFF',
    description:
      'Temporarily pause public website viewing & online enquiries (Maintenance Mode). /admin and health checks stay fully online.',
    icon: Power,
  },
];

type MediaTargetField =
  | 'logoMediaId'
  | 'faviconMediaId'
  | 'authoritySignatureMediaId'
  | 'documentWatermarkMediaId'
  | 'siteBackgroundDesktopMediaId'
  | 'siteBackgroundMobileMediaId'
  | 'ogImageMediaId'
  | 'upiQrMediaId'
  | 'backgroundImageMediaId';

const EMPTY_BANK_DETAILS: DonationBankDetails = {
  accountName: '',
  accountNumber: '',
  ifscCode: '',
  bankName: '',
  branch: '',
  upiId: '',
  upiQrMediaId: null,
};

function formatApiError(err: unknown, fallback: string): string {
  if (err instanceof ApiClientError) {
    if (err.details && err.details.length > 0) {
      return `${err.message} (${err.details.map((d) => `${d.field}: ${d.message}`).join('; ')})`;
    }
    return err.message;
  }
  return fallback;
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function isVerifiedContactEntry(value: string | null | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return !trimmed.toUpperCase().startsWith('[PLACEHOLDER');
}

function isValidEmailAddress(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export function SettingsPage() {
  const { user } = useAuth();
  const isSuperAdmin = Boolean(user?.roles.includes('SUPER_ADMIN'));
  const visibleTabs = React.useMemo(
    () =>
      SETTINGS_TABS.filter(
        (tab) => tab.key !== 'site_availability' || isSuperAdmin,
      ),
    [isSuperAdmin],
  );
  const [activeTab, setActiveTab] =
    React.useState<WebsiteSettingKey>('site_identity');
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [updatedAtByKey, setUpdatedAtByKey] = React.useState<
    Partial<Record<WebsiteSettingKey, string>>
  >({});

  const [siteIdentity, setSiteIdentity] = React.useState<SiteIdentitySetting>({
    name: '',
    tagline: '',
    establishedYear: 2018,
    logoMediaId: null,
    faviconMediaId: null,
    authorityName: null,
    authorityDesignation: null,
    authoritySignatureMediaId: null,
    documentWatermarkMediaId: null,
    backgroundImageMediaId: null,
    backgroundImageDesktopMediaId: null,
    backgroundImageMobileMediaId: null,
    backgroundOpacity: 12,
    documentWatermarkOpacity: 8,
  });
  const [siteBgMeta, setSiteBgMeta] = React.useState<{
    desktop: { width: number | null; height: number | null };
    mobile: { width: number | null; height: number | null };
  }>({
    desktop: { width: null, height: null },
    mobile: { width: null, height: null },
  });
  const [contactInfo, setContactInfo] = React.useState<ContactInfoSetting>({
    address: '',
    city: '',
    district: '',
    state: '',
    phones: [''],
    whatsappNumber: '',
    email: '',
    officeHours: '',
    googleMapsEmbedUrl: '',
    googleMapsLink: '',
  });
  const [socialLinks, setSocialLinks] = React.useState<SocialLinksSetting>({
    facebook: null,
    instagram: null,
    youtube: null,
    linkedin: null,
  });
  const [seoDefaults, setSeoDefaults] = React.useState<SeoDefaultsSetting>({
    defaultTitle: '',
    titleTemplate: '',
    defaultDescription: '',
    ogImageMediaId: null,
  });
  const [donationInfo, setDonationInfo] = React.useState<DonationInfoSetting>({
    enabled: true,
    introText: '',
    bankDetailsAuthorized: false,
    bankDetails: null,
  });
  const [bankDraft, setBankDraft] =
    React.useState<DonationBankDetails>(EMPTY_BANK_DETAILS);
  const [announcementBanner, setAnnouncementBanner] =
    React.useState<AnnouncementBannerSetting>({
      enabled: false,
      text: '',
      ctaLabel: null,
      ctaUrl: null,
      backgroundImageMediaId: null,
      backgroundImageOpacity: 25,
    });
  const [siteAvailability, setSiteAvailability] =
    React.useState<SiteAvailabilitySetting>({
      maintenanceMode: false,
      title: 'Website Temporarily Under Maintenance',
      message:
        'We are currently performing brief updates to serve you better. Our rehabilitation centre in Bolpur remains open and reachable by phone or email.',
      expectedBack: null,
    });
  const [savedMaintenanceMode, setSavedMaintenanceMode] = React.useState(false);
  const [confirmOfflineOpen, setConfirmOfflineOpen] = React.useState(false);

  const [mediaPreviewUrls, setMediaPreviewUrls] = React.useState<
    Record<MediaTargetField, string | null>
  >({
    logoMediaId: null,
    faviconMediaId: null,
    authoritySignatureMediaId: null,
    documentWatermarkMediaId: null,
    siteBackgroundDesktopMediaId: null,
    siteBackgroundMobileMediaId: null,
    ogImageMediaId: null,
    upiQrMediaId: null,
    backgroundImageMediaId: null,
  });
  const [pickerTarget, setPickerTarget] =
    React.useState<MediaTargetField | null>(null);

  const loadSettings = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [adminRows, publicSettings] = await Promise.all([
        fetchAdminSettings(),
        fetchPublicSettings(),
      ]);

      const rowMap = new Map<string, AdminWebsiteSettingView>();
      const timestamps: Partial<Record<WebsiteSettingKey, string>> = {};
      for (const row of adminRows) {
        rowMap.set(row.key, row);
        timestamps[row.key as WebsiteSettingKey] = row.updatedAt;
      }
      setUpdatedAtByKey(timestamps);

      const rawSite = rowMap.get('site_identity')?.valueJson;
      setSiteIdentity({
        name: asString(rawSite?.name, publicSettings.site_identity.name),
        tagline: asString(
          rawSite?.tagline,
          publicSettings.site_identity.tagline,
        ),
        establishedYear: asNumber(
          rawSite?.establishedYear,
          publicSettings.site_identity.establishedYear,
        ),
        logoMediaId: asNullableString(
          rawSite?.logoMediaId ?? publicSettings.site_identity.logoMediaId,
        ),
        faviconMediaId: asNullableString(
          rawSite?.faviconMediaId ??
            publicSettings.site_identity.faviconMediaId,
        ),
        authorityName: asNullableString(
          rawSite?.authorityName ?? publicSettings.site_identity.authorityName,
        ),
        authorityDesignation: asNullableString(
          rawSite?.authorityDesignation ??
            publicSettings.site_identity.authorityDesignation,
        ),
        authoritySignatureMediaId: asNullableString(
          rawSite?.authoritySignatureMediaId ??
            publicSettings.site_identity.authoritySignatureMediaId,
        ),
        documentWatermarkMediaId: asNullableString(
          rawSite?.documentWatermarkMediaId ??
            publicSettings.site_identity.documentWatermarkMediaId,
        ),
        documentWatermarkOpacity: asNumber(
          rawSite?.documentWatermarkOpacity ??
            publicSettings.site_identity.documentWatermarkOpacity,
          8,
        ),
        backgroundImageMediaId: asNullableString(
          rawSite?.backgroundImageMediaId ??
            publicSettings.site_identity.backgroundImageMediaId,
        ),
        backgroundImageDesktopMediaId: asNullableString(
          rawSite?.backgroundImageDesktopMediaId,
        ),
        backgroundImageMobileMediaId: asNullableString(
          rawSite?.backgroundImageMobileMediaId,
        ),
        backgroundOpacity: asNumber(
          rawSite?.backgroundOpacity ??
            publicSettings.site_identity.backgroundOpacity,
          12,
        ),
      });

      const rawContact = rowMap.get('contact_info')?.valueJson;
      const rawPhones = Array.isArray(rawContact?.phones)
        ? rawContact.phones.filter((p): p is string => typeof p === 'string')
        : publicSettings.contact_info.phones;
      setContactInfo({
        address: asString(
          rawContact?.address,
          publicSettings.contact_info.address,
        ),
        city: asString(rawContact?.city, publicSettings.contact_info.city),
        district: asString(
          rawContact?.district,
          publicSettings.contact_info.district,
        ),
        state: asString(rawContact?.state, publicSettings.contact_info.state),
        phones: rawPhones.length > 0 ? rawPhones : [''],
        whatsappNumber: asString(
          rawContact?.whatsappNumber,
          publicSettings.contact_info.whatsappNumber,
        ),
        email: asString(rawContact?.email, publicSettings.contact_info.email),
        officeHours: asString(
          rawContact?.officeHours,
          publicSettings.contact_info.officeHours,
        ),
        googleMapsEmbedUrl: asString(
          rawContact?.googleMapsEmbedUrl,
          publicSettings.contact_info.googleMapsEmbedUrl,
        ),
        googleMapsLink: asString(
          rawContact?.googleMapsLink,
          publicSettings.contact_info.googleMapsLink,
        ),
      });

      const rawSocial = rowMap.get('social_links')?.valueJson;
      setSocialLinks({
        facebook: asNullableString(
          rawSocial?.facebook ?? publicSettings.social_links.facebook,
        ),
        instagram: asNullableString(
          rawSocial?.instagram ?? publicSettings.social_links.instagram,
        ),
        youtube: asNullableString(
          rawSocial?.youtube ?? publicSettings.social_links.youtube,
        ),
        linkedin: asNullableString(
          rawSocial?.linkedin ?? publicSettings.social_links.linkedin,
        ),
      });

      const rawSeo = rowMap.get('seo_defaults')?.valueJson;
      setSeoDefaults({
        defaultTitle: asString(
          rawSeo?.defaultTitle,
          publicSettings.seo_defaults.defaultTitle,
        ),
        titleTemplate: asString(
          rawSeo?.titleTemplate,
          publicSettings.seo_defaults.titleTemplate,
        ),
        defaultDescription: asString(
          rawSeo?.defaultDescription,
          publicSettings.seo_defaults.defaultDescription,
        ),
        ogImageMediaId: asNullableString(
          rawSeo?.ogImageMediaId ?? publicSettings.seo_defaults.ogImageMediaId,
        ),
      });

      const rawDonation = rowMap.get('donation_info')?.valueJson;
      const authorized = asBoolean(
        rawDonation?.bankDetailsAuthorized,
        publicSettings.donation_info.bankDetailsAuthorized,
      );
      const rawBank =
        (rawDonation?.bankDetails as DonationBankDetails | null | undefined) ??
        publicSettings.donation_info.bankDetails;
      setDonationInfo({
        enabled: asBoolean(
          rawDonation?.enabled,
          publicSettings.donation_info.enabled,
        ),
        introText: asString(
          rawDonation?.introText,
          publicSettings.donation_info.introText,
        ),
        bankDetailsAuthorized: authorized,
        bankDetails: rawBank ?? null,
      });
      setBankDraft(
        rawBank
          ? {
              accountName: rawBank.accountName ?? '',
              accountNumber: rawBank.accountNumber ?? '',
              ifscCode: rawBank.ifscCode ?? '',
              bankName: rawBank.bankName ?? '',
              branch: rawBank.branch ?? '',
              upiId: rawBank.upiId ?? '',
              upiQrMediaId: rawBank.upiQrMediaId ?? null,
            }
          : EMPTY_BANK_DETAILS,
      );

      const rawBanner = rowMap.get('announcement_banner')?.valueJson;
      setAnnouncementBanner({
        enabled: asBoolean(
          rawBanner?.enabled,
          publicSettings.announcement_banner.enabled,
        ),
        text: asString(
          rawBanner?.text,
          publicSettings.announcement_banner.text,
        ),
        ctaLabel: asNullableString(
          rawBanner?.ctaLabel ?? publicSettings.announcement_banner.ctaLabel,
        ),
        ctaUrl: asNullableString(
          rawBanner?.ctaUrl ?? publicSettings.announcement_banner.ctaUrl,
        ),
        backgroundImageMediaId: asNullableString(
          rawBanner?.backgroundImageMediaId ??
            publicSettings.announcement_banner.backgroundImageMediaId,
        ),
        backgroundImageOpacity: Math.min(
          60,
          Math.max(
            0,
            asNumber(
              rawBanner?.backgroundImageOpacity,
              publicSettings.announcement_banner.backgroundImageOpacity ?? 25,
            ),
          ),
        ),
      });

      const rawAvailability = rowMap.get('site_availability')?.valueJson;
      const pubAvailability = publicSettings.site_availability;
      const resolvedMaintenance = asBoolean(
        rawAvailability?.maintenanceMode,
        pubAvailability?.maintenanceMode ?? false,
      );
      setSiteAvailability({
        maintenanceMode: resolvedMaintenance,
        title: asString(
          rawAvailability?.title,
          pubAvailability?.title ?? 'Website Temporarily Under Maintenance',
        ),
        message: asString(
          rawAvailability?.message,
          pubAvailability?.message ??
            'We are currently performing brief updates to serve you better. Our rehabilitation centre in Bolpur remains open and reachable by phone or email.',
        ),
        expectedBack: asNullableString(
          rawAvailability?.expectedBack ??
            pubAvailability?.expectedBack ??
            null,
        ),
      });
      setSavedMaintenanceMode(resolvedMaintenance);

      setMediaPreviewUrls({
        logoMediaId: publicSettings.site_identity.logoUrl ?? null,
        faviconMediaId: publicSettings.site_identity.faviconUrl ?? null,
        authoritySignatureMediaId:
          publicSettings.site_identity.authoritySignatureUrl ?? null,
        documentWatermarkMediaId:
          publicSettings.site_identity.documentWatermarkUrl ?? null,
        siteBackgroundDesktopMediaId:
          publicSettings.site_identity.backgroundImageDesktopUrl ??
          publicSettings.site_identity.backgroundImageUrl ??
          null,
        siteBackgroundMobileMediaId:
          publicSettings.site_identity.backgroundImageMobileUrl ?? null,
        ogImageMediaId: publicSettings.seo_defaults.ogImageUrl ?? null,
        upiQrMediaId:
          publicSettings.donation_info.bankDetails?.upiQrImageUrl ?? null,
        backgroundImageMediaId:
          publicSettings.announcement_banner.backgroundImageUrl ?? null,
      });
    } catch (err) {
      setError(formatApiError(err, 'Unable to load website settings.'));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  function handleSelectMedia(asset: MediaAssetView) {
    if (!pickerTarget) return;
    if (pickerTarget === 'logoMediaId') {
      setSiteIdentity((prev) => ({ ...prev, logoMediaId: asset.id }));
    } else if (pickerTarget === 'faviconMediaId') {
      setSiteIdentity((prev) => ({ ...prev, faviconMediaId: asset.id }));
    } else if (pickerTarget === 'authoritySignatureMediaId') {
      setSiteIdentity((prev) => ({
        ...prev,
        authoritySignatureMediaId: asset.id,
      }));
    } else if (pickerTarget === 'documentWatermarkMediaId') {
      setSiteIdentity((prev) => ({
        ...prev,
        documentWatermarkMediaId: asset.id,
      }));
    } else if (pickerTarget === 'siteBackgroundDesktopMediaId') {
      setSiteIdentity((prev) => ({
        ...prev,
        backgroundImageMediaId: asset.id,
        backgroundImageDesktopMediaId: asset.id,
      }));
      setSiteBgMeta((prev) => ({
        ...prev,
        desktop: { width: asset.width ?? null, height: asset.height ?? null },
      }));
    } else if (pickerTarget === 'siteBackgroundMobileMediaId') {
      setSiteIdentity((prev) => ({
        ...prev,
        backgroundImageMobileMediaId: asset.id,
      }));
      setSiteBgMeta((prev) => ({
        ...prev,
        mobile: { width: asset.width ?? null, height: asset.height ?? null },
      }));
    } else if (pickerTarget === 'ogImageMediaId') {
      setSeoDefaults((prev) => ({ ...prev, ogImageMediaId: asset.id }));
    } else if (pickerTarget === 'upiQrMediaId') {
      setBankDraft((prev) => ({ ...prev, upiQrMediaId: asset.id }));
    } else if (pickerTarget === 'backgroundImageMediaId') {
      setAnnouncementBanner((prev) => ({
        ...prev,
        backgroundImageMediaId: asset.id,
      }));
    }
    setMediaPreviewUrls((prev) => ({
      ...prev,
      [pickerTarget]: asset.publicUrl,
    }));
    setPickerTarget(null);
  }

  function handleClearMedia(field: MediaTargetField) {
    if (field === 'logoMediaId') {
      setSiteIdentity((prev) => ({ ...prev, logoMediaId: null }));
    } else if (field === 'faviconMediaId') {
      setSiteIdentity((prev) => ({ ...prev, faviconMediaId: null }));
    } else if (field === 'authoritySignatureMediaId') {
      setSiteIdentity((prev) => ({ ...prev, authoritySignatureMediaId: null }));
    } else if (field === 'documentWatermarkMediaId') {
      setSiteIdentity((prev) => ({ ...prev, documentWatermarkMediaId: null }));
    } else if (field === 'siteBackgroundDesktopMediaId') {
      setSiteIdentity((prev) => ({
        ...prev,
        backgroundImageMediaId: null,
        backgroundImageDesktopMediaId: null,
      }));
      setSiteBgMeta((prev) => ({
        ...prev,
        desktop: { width: null, height: null },
      }));
    } else if (field === 'siteBackgroundMobileMediaId') {
      setSiteIdentity((prev) => ({
        ...prev,
        backgroundImageMobileMediaId: null,
      }));
      setSiteBgMeta((prev) => ({
        ...prev,
        mobile: { width: null, height: null },
      }));
    } else if (field === 'ogImageMediaId') {
      setSeoDefaults((prev) => ({ ...prev, ogImageMediaId: null }));
    } else if (field === 'upiQrMediaId') {
      setBankDraft((prev) => ({ ...prev, upiQrMediaId: null }));
    } else if (field === 'backgroundImageMediaId') {
      setAnnouncementBanner((prev) => ({
        ...prev,
        backgroundImageMediaId: null,
      }));
    }
    setMediaPreviewUrls((prev) => ({ ...prev, [field]: null }));
  }

  async function handleSaveActiveTab(event: React.FormEvent<HTMLFormElement>) {
    await commitSave(event);
  }

  async function commitSave(event?: React.FormEvent) {
    event?.preventDefault();
    if (
      activeTab === 'site_availability' &&
      siteAvailability.maintenanceMode &&
      !savedMaintenanceMode &&
      !confirmOfflineOpen
    ) {
      setConfirmOfflineOpen(true);
      return;
    }
    setConfirmOfflineOpen(false);
    setSaving(true);
    setError(null);
    setNotice(null);

    try {
      let payload: Record<string, unknown>;

      switch (activeTab) {
        case 'site_identity': {
          payload = {
            name: siteIdentity.name.trim(),
            tagline: siteIdentity.tagline.trim(),
            establishedYear: Number(siteIdentity.establishedYear),
            logoMediaId: siteIdentity.logoMediaId,
            faviconMediaId: siteIdentity.faviconMediaId,
            authorityName: siteIdentity.authorityName?.trim() || null,
            authorityDesignation:
              siteIdentity.authorityDesignation?.trim() || null,
            authoritySignatureMediaId:
              siteIdentity.authoritySignatureMediaId ?? null,
            documentWatermarkMediaId:
              siteIdentity.documentWatermarkMediaId ?? null,
            documentWatermarkOpacity: Math.min(
              60,
              Math.max(0, Number(siteIdentity.documentWatermarkOpacity ?? 8)),
            ),
            backgroundImageMediaId:
              siteIdentity.backgroundImageDesktopMediaId ??
              siteIdentity.backgroundImageMediaId ??
              null,
            backgroundImageDesktopMediaId:
              siteIdentity.backgroundImageDesktopMediaId ?? null,
            backgroundImageMobileMediaId:
              siteIdentity.backgroundImageMobileMediaId ?? null,
            backgroundOpacity: Math.min(
              60,
              Math.max(0, Number(siteIdentity.backgroundOpacity ?? 12)),
            ),
          };
          break;
        }
        case 'contact_info': {
          const cleanedPhones = contactInfo.phones
            .map((p) => p.trim())
            .filter(Boolean);
          if (cleanedPhones.length === 0) {
            setError('Provide at least one contact phone number.');
            setSaving(false);
            return;
          }
          const emailTrimmed = contactInfo.email.trim();
          if (
            isVerifiedContactEntry(emailTrimmed) &&
            !isValidEmailAddress(emailTrimmed)
          ) {
            setError(
              'Enter a valid Official Email address (for example: contact@bolpurshantifoundation.org).',
            );
            setSaving(false);
            return;
          }
          payload = {
            address: contactInfo.address.trim(),
            city: contactInfo.city.trim(),
            district: contactInfo.district.trim(),
            state: contactInfo.state.trim(),
            phones: cleanedPhones,
            whatsappNumber: contactInfo.whatsappNumber.trim(),
            email: emailTrimmed,
            officeHours: contactInfo.officeHours.trim(),
            googleMapsEmbedUrl: contactInfo.googleMapsEmbedUrl.trim(),
            googleMapsLink: contactInfo.googleMapsLink.trim(),
          };
          break;
        }
        case 'social_links': {
          payload = {
            facebook: socialLinks.facebook?.trim() || null,
            instagram: socialLinks.instagram?.trim() || null,
            youtube: socialLinks.youtube?.trim() || null,
            linkedin: socialLinks.linkedin?.trim() || null,
          };
          break;
        }
        case 'seo_defaults': {
          payload = {
            defaultTitle: seoDefaults.defaultTitle.trim(),
            titleTemplate: seoDefaults.titleTemplate.trim(),
            defaultDescription: seoDefaults.defaultDescription.trim(),
            ogImageMediaId: seoDefaults.ogImageMediaId,
          };
          break;
        }
        case 'donation_info': {
          payload = {
            enabled: donationInfo.enabled,
            introText: donationInfo.introText.trim(),
            bankDetailsAuthorized: donationInfo.bankDetailsAuthorized,
            bankDetails: donationInfo.bankDetailsAuthorized
              ? {
                  accountName: bankDraft.accountName.trim(),
                  accountNumber: bankDraft.accountNumber.trim(),
                  ifscCode: bankDraft.ifscCode.trim(),
                  bankName: bankDraft.bankName.trim(),
                  ...(bankDraft.branch?.trim()
                    ? { branch: bankDraft.branch.trim() }
                    : {}),
                  ...(bankDraft.upiId?.trim()
                    ? { upiId: bankDraft.upiId.trim() }
                    : {}),
                  upiQrMediaId: bankDraft.upiQrMediaId ?? null,
                }
              : null,
          };
          break;
        }
        case 'announcement_banner': {
          payload = {
            enabled: announcementBanner.enabled,
            text: announcementBanner.text.trim(),
            ctaLabel: announcementBanner.ctaLabel?.trim() || null,
            ctaUrl: announcementBanner.ctaUrl?.trim() || null,
            backgroundImageMediaId:
              announcementBanner.backgroundImageMediaId ?? null,
            backgroundImageOpacity: Math.min(
              60,
              Math.max(
                0,
                Number(announcementBanner.backgroundImageOpacity ?? 25),
              ),
            ),
          };
          break;
        }
        case 'site_availability': {
          payload = {
            maintenanceMode: siteAvailability.maintenanceMode,
            title:
              siteAvailability.title.trim() ||
              'Website Temporarily Under Maintenance',
            message: siteAvailability.message.trim(),
            expectedBack: siteAvailability.expectedBack?.trim() || null,
          };
          break;
        }
      }

      const saved = await updateAdminSetting(activeTab, payload);
      setUpdatedAtByKey((prev) => ({
        ...prev,
        [activeTab]: saved.updatedAt,
      }));
      if (activeTab === 'site_availability') {
        setSavedMaintenanceMode(siteAvailability.maintenanceMode);
      }
      if (activeTab === 'site_identity') {
        notifySiteIdentityUpdated({
          name: siteIdentity.name.trim(),
          establishedYear: Number(siteIdentity.establishedYear),
          logoUrl: mediaPreviewUrls.logoMediaId,
          faviconUrl: mediaPreviewUrls.faviconMediaId,
        });
      }
      const tabLabel =
        SETTINGS_TABS.find((t) => t.key === activeTab)?.label ?? activeTab;
      setNotice(
        activeTab === 'site_availability'
          ? siteAvailability.maintenanceMode
            ? 'Public website is now OFF (Maintenance Mode active). /admin, /api/v1/health, and signed Draft Preview remain online.'
            : 'Public website is now LIVE and open to visitors.'
          : `${tabLabel} settings saved, logged to the audit trail, and queued for frontend revalidation.`,
      );
    } catch (err) {
      setError(formatApiError(err, 'Unable to save website settings.'));
    } finally {
      setSaving(false);
    }
  }

  const activeTabMeta =
    SETTINGS_TABS.find((tab) => tab.key === activeTab) ?? SETTINGS_TABS[0];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 rounded-lg border border-[#D8E3E1] bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
            Global Configuration
          </p>
          <h1 className="mt-1 text-2xl font-bold text-[#1A2423]">
            Website Settings
          </h1>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Update verified foundation identity, Bolpur campus contacts, SEO
            defaults, donation disclosures, and top announcement banner.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => void loadSettings()}
          disabled={loading || saving}
        >
          <RefreshCw
            className={cn('h-4 w-4', loading && 'animate-spin')}
            aria-hidden="true"
          />
          <span>Reload</span>
        </Button>
      </div>

      {savedMaintenanceMode ? (
        <Alert variant="warning">
          <strong>Public Website is currently OFF (Maintenance Mode).</strong>{' '}
          Visitors see the Maintenance page and online enquiries are paused
          (HTTP 503). The Admin Portal, health endpoint, and signed Draft
          Preview remain fully operational.
        </Alert>
      ) : null}
      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Website settings sections"
        className="flex flex-wrap gap-2 rounded-lg border border-[#D8E3E1] bg-white p-2"
      >
        {visibleTabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = tab.key === activeTab;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => {
                setActiveTab(tab.key);
                setError(null);
                setNotice(null);
              }}
              className={cn(
                'inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-sm font-medium transition-colors',
                isActive
                  ? 'bg-[#1E5F5B] text-white shadow-xs'
                  : 'text-[#4A5D5B] hover:bg-[#EEF4F3] hover:text-[#1A2423]',
              )}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Active Tab Form */}
      <Card>
        <CardHeader className="flex flex-col gap-2 border-b border-[#F1F5F9] sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-lg">{activeTabMeta.label}</CardTitle>
            <CardDescription>{activeTabMeta.description}</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="neutral" className="font-mono text-[11px]">
              {activeTab}
            </Badge>
            {updatedAtByKey[activeTab] ? (
              <span className="text-xs text-[#4A5D5B]">
                Updated {formatAdminTimestamp(updatedAtByKey[activeTab])}
              </span>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="pt-6">
          {loading ? (
            <div className="space-y-3 py-6">
              <div className="h-10 animate-pulse rounded bg-[#EEF4F3]" />
              <div className="h-10 animate-pulse rounded bg-[#EEF4F3]" />
              <div className="h-24 animate-pulse rounded bg-[#EEF4F3]" />
            </div>
          ) : (
            <form
              onSubmit={(event) => void handleSaveActiveTab(event)}
              className="space-y-5"
            >
              {activeTab === 'site_identity' ? (
                <div className="space-y-5">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="site-name">Foundation Name *</Label>
                      <Input
                        id="site-name"
                        value={siteIdentity.name}
                        onChange={(e) =>
                          setSiteIdentity((prev) => ({
                            ...prev,
                            name: e.target.value,
                          }))
                        }
                        required
                        maxLength={160}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="site-year">Established Year *</Label>
                      <Input
                        id="site-year"
                        type="number"
                        min={1900}
                        max={2100}
                        value={siteIdentity.establishedYear}
                        onChange={(e) =>
                          setSiteIdentity((prev) => ({
                            ...prev,
                            establishedYear: Number(e.target.value) || 2018,
                          }))
                        }
                        required
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="site-tagline">Tagline *</Label>
                    <Input
                      id="site-tagline"
                      value={siteIdentity.tagline}
                      onChange={(e) =>
                        setSiteIdentity((prev) => ({
                          ...prev,
                          tagline: e.target.value,
                        }))
                      }
                      required
                      maxLength={240}
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <MediaSlotField
                      label="Official Logo"
                      helperText="Displayed in the public website header & footer."
                      mediaId={siteIdentity.logoMediaId}
                      previewUrl={mediaPreviewUrls.logoMediaId}
                      onPick={() => setPickerTarget('logoMediaId')}
                      onClear={() => handleClearMedia('logoMediaId')}
                    />
                    <MediaSlotField
                      label="Favicon"
                      helperText="Square browser tab icon from Media Library."
                      mediaId={siteIdentity.faviconMediaId}
                      previewUrl={mediaPreviewUrls.faviconMediaId}
                      onPick={() => setPickerTarget('faviconMediaId')}
                      onClear={() => handleClearMedia('faviconMediaId')}
                    />
                  </div>

                  <div className="min-w-0 space-y-4 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3.5 sm:p-4">
                    <div>
                      <p className="text-sm font-semibold text-[#1A2423]">
                        Responsive Website Background Images
                      </p>
                      <p className="text-xs text-[#4A5D5B]">
                        Upload separate background images for desktop and
                        mobile. Desktop views (&ge; 768px) use the landscape
                        image; mobile views (&le; 767px) use the portrait image
                        (falling back to the desktop image if unset). Leave both
                        empty to display the built-in sanctuary background.
                      </p>
                    </div>
                    <div className="grid min-w-0 gap-4 lg:grid-cols-2">
                      <div className="min-w-0 space-y-2">
                        <MediaSlotField
                          label="Desktop Background (Landscape)"
                          helperText="Recommended 1600×900px; minimum 960×540px. Category: Website Backgrounds — Desktop."
                          mediaId={
                            siteIdentity.backgroundImageDesktopMediaId ??
                            siteIdentity.backgroundImageMediaId ??
                            null
                          }
                          previewUrl={
                            mediaPreviewUrls.siteBackgroundDesktopMediaId
                          }
                          onPick={() =>
                            setPickerTarget('siteBackgroundDesktopMediaId')
                          }
                          onClear={() =>
                            handleClearMedia('siteBackgroundDesktopMediaId')
                          }
                        />
                        {siteBgMeta.desktop.width &&
                        siteBgMeta.desktop.height &&
                        (siteBgMeta.desktop.width <=
                          siteBgMeta.desktop.height ||
                          siteBgMeta.desktop.width < 1280) ? (
                          <Alert variant="warning">
                            Selected desktop image is {siteBgMeta.desktop.width}
                            &times;{siteBgMeta.desktop.height}px. A landscape
                            image at least 1280&times;720px is recommended.
                          </Alert>
                        ) : null}
                      </div>
                      <div className="min-w-0 space-y-2">
                        <MediaSlotField
                          label="Mobile Background (Portrait)"
                          helperText="Recommended 1080×1920px; minimum 540×960px. Category: Website Backgrounds — Mobile."
                          mediaId={
                            siteIdentity.backgroundImageMobileMediaId ?? null
                          }
                          previewUrl={
                            mediaPreviewUrls.siteBackgroundMobileMediaId
                          }
                          onPick={() =>
                            setPickerTarget('siteBackgroundMobileMediaId')
                          }
                          onClear={() =>
                            handleClearMedia('siteBackgroundMobileMediaId')
                          }
                        />
                        {siteBgMeta.mobile.width &&
                        siteBgMeta.mobile.height &&
                        (siteBgMeta.mobile.height <= siteBgMeta.mobile.width ||
                          siteBgMeta.mobile.height < 1280) ? (
                          <Alert variant="warning">
                            Selected mobile image is {siteBgMeta.mobile.width}
                            &times;{siteBgMeta.mobile.height}px. A portrait
                            image at least 720&times;1280px is recommended.
                          </Alert>
                        ) : null}
                      </div>
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#1A2423]">
                        <Label htmlFor="site-bg-opacity">
                          Background Transparency / Visibility
                        </Label>
                        <span className="shrink-0 font-mono text-[#1E5F5B] tabular-nums">
                          {siteIdentity.backgroundOpacity ?? 12}%
                        </span>
                      </div>
                      <input
                        id="site-bg-opacity"
                        type="range"
                        min={0}
                        max={60}
                        step={1}
                        value={siteIdentity.backgroundOpacity ?? 12}
                        onChange={(e) =>
                          setSiteIdentity((prev) => ({
                            ...prev,
                            backgroundOpacity: Number(e.target.value),
                          }))
                        }
                        className="h-2 w-full cursor-pointer accent-[#1E5F5B]"
                      />
                      <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
                        <div className="relative min-h-28 min-w-0 overflow-hidden rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-4">
                          {mediaPreviewUrls.siteBackgroundDesktopMediaId ? (
                            <>
                              <img
                                src={
                                  mediaPreviewUrls.siteBackgroundDesktopMediaId
                                }
                                alt=""
                                style={{
                                  opacity:
                                    (siteIdentity.backgroundOpacity ?? 12) /
                                    100,
                                }}
                                className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                              />
                              <div
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(248,250,249,0.12)_0%,rgba(248,250,249,0.22)_55%,rgba(248,250,249,0.32)_100%)]"
                              />
                            </>
                          ) : null}
                          <div className="relative">
                            <p className="text-xs font-semibold text-[#1A2423]">
                              Desktop readability preview
                            </p>
                            <p className="mt-0.5 text-[11px] text-[#4A5D5B]">
                              Sample text at{' '}
                              {siteIdentity.backgroundOpacity ?? 12}% opacity.
                            </p>
                          </div>
                        </div>
                        <div className="relative mx-auto aspect-[9/16] w-full max-w-[110px] overflow-hidden rounded-lg border border-[#D8E3E1] bg-[#F8FAF9]">
                          {mediaPreviewUrls.siteBackgroundMobileMediaId ||
                          mediaPreviewUrls.siteBackgroundDesktopMediaId ? (
                            <img
                              src={
                                mediaPreviewUrls.siteBackgroundMobileMediaId ??
                                mediaPreviewUrls.siteBackgroundDesktopMediaId ??
                                ''
                              }
                              alt=""
                              style={{
                                opacity:
                                  (siteIdentity.backgroundOpacity ?? 12) / 100,
                              }}
                              className="absolute inset-0 h-full w-full object-cover"
                            />
                          ) : null}
                          <span className="absolute inset-x-1 bottom-2 rounded bg-white/80 px-1 py-1 text-center text-[9px] font-semibold text-[#1A2423]">
                            Mobile preview
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-4 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-4">
                    <div>
                      <p className="text-sm font-semibold text-[#1A2423]">
                        Invoice Signatory (Authority)
                      </p>
                      <p className="text-xs text-[#4A5D5B]">
                        Printed above &ldquo;Authorised by&rdquo; on generated
                        SF-REP-04 patient invoices when provided.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="site-authority-name">
                          Name of Authority
                        </Label>
                        <Input
                          id="site-authority-name"
                          placeholder="e.g. Dr. Anirban Sen"
                          value={siteIdentity.authorityName ?? ''}
                          onChange={(e) =>
                            setSiteIdentity((prev) => ({
                              ...prev,
                              authorityName: e.target.value,
                            }))
                          }
                          maxLength={160}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="site-authority-designation">
                          Designation
                        </Label>
                        <Input
                          id="site-authority-designation"
                          placeholder="e.g. Chairman"
                          value={siteIdentity.authorityDesignation ?? ''}
                          onChange={(e) =>
                            setSiteIdentity((prev) => ({
                              ...prev,
                              authorityDesignation: e.target.value,
                            }))
                          }
                          maxLength={160}
                        />
                      </div>
                    </div>
                    <MediaSlotField
                      label="Signature of the Authority"
                      helperText="Upload or pick a clean signature image (PNG/WebP/JPEG) from Media Library."
                      mediaId={siteIdentity.authoritySignatureMediaId ?? null}
                      previewUrl={mediaPreviewUrls.authoritySignatureMediaId}
                      onPick={() =>
                        setPickerTarget('authoritySignatureMediaId')
                      }
                      onClear={() =>
                        handleClearMedia('authoritySignatureMediaId')
                      }
                    />
                  </div>

                  <div className="space-y-4 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-4">
                    <div>
                      <p className="text-sm font-semibold text-[#1A2423]">
                        Document Watermark
                      </p>
                      <p className="text-xs text-[#4A5D5B]">
                        Optional image used as a centered watermark behind each
                        page of generated statement PDFs and exported Word
                        admission records. It stays separate from the website
                        logo and invoice signature.
                      </p>
                    </div>
                    <MediaSlotField
                      label="Document Watermark"
                      helperText="Choose a logo or other clean image from Media Library. High-resolution images are scaled to fit while preserving their proportions."
                      mediaId={siteIdentity.documentWatermarkMediaId ?? null}
                      previewUrl={mediaPreviewUrls.documentWatermarkMediaId}
                      onPick={() =>
                        setPickerTarget('documentWatermarkMediaId')
                      }
                      onClear={() =>
                        handleClearMedia('documentWatermarkMediaId')
                      }
                    />
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs font-medium text-[#1A2423]">
                        <Label htmlFor="document-watermark-opacity">
                          Watermark opacity
                        </Label>
                        <span className="font-mono text-[#1E5F5B] tabular-nums">
                          {siteIdentity.documentWatermarkOpacity ?? 8}%
                        </span>
                      </div>
                      <input
                        id="document-watermark-opacity"
                        type="range"
                        min={0}
                        max={60}
                        step={1}
                        value={siteIdentity.documentWatermarkOpacity ?? 8}
                        onChange={(event) =>
                          setSiteIdentity((prev) => ({
                            ...prev,
                            documentWatermarkOpacity: Number(event.target.value),
                          }))
                        }
                        className="h-2 w-full cursor-pointer accent-[#1E5F5B]"
                      />
                      <div className="relative flex min-h-32 items-center justify-center overflow-hidden rounded-lg border border-[#D8E3E1] bg-white p-4">
                        {mediaPreviewUrls.documentWatermarkMediaId ? (
                          <img
                            src={mediaPreviewUrls.documentWatermarkMediaId}
                            alt=""
                            style={{
                              opacity:
                                (siteIdentity.documentWatermarkOpacity ?? 8) /
                                100,
                            }}
                            className="pointer-events-none absolute inset-0 m-auto max-h-[90%] max-w-[75%] object-contain"
                          />
                        ) : (
                          <span className="text-xs text-[#7A8C89]">
                            Select an image to preview the watermark.
                          </span>
                        )}
                        <div className="relative z-10 space-y-2 rounded bg-white/75 px-3 py-2 text-center text-xs text-[#1A2423]">
                          <p className="font-semibold">Document text preview</p>
                          <p>Watermark sits behind the page content.</p>
                        </div>
                      </div>
                      <p className="text-xs text-[#4A5D5B]">
                        Adjustable from 0% to 60%. At 0% the selected image is
                        hidden. The recommended default is 8% to keep document
                        text clear.
                      </p>
                    </div>
                  </div>
                </div>
              ) : null}

              {activeTab === 'contact_info' ? (
                <div className="space-y-5">
                  <Alert variant="info">
                    <span>
                      Verified telephone numbers, WhatsApp, email, office hours,
                      and location details saved here populate the Site Header,
                      Footer, Homepage Contact Summary tiles,{' '}
                      <code>/contact</code>, and <code>/enquire</code>. Entries
                      starting with <code>[PLACEHOLDER</code> stay hidden on the
                      public website until replaced.
                    </span>
                  </Alert>

                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] px-3.5 py-2.5 text-xs">
                    <span className="font-semibold text-[#1A2423]">
                      Public Verification Status:
                    </span>
                    <Badge
                      variant={
                        isVerifiedContactEntry(contactInfo.address) &&
                        isVerifiedContactEntry(contactInfo.city)
                          ? 'success'
                          : 'warning'
                      }
                    >
                      Location:{' '}
                      {isVerifiedContactEntry(contactInfo.address)
                        ? 'Verified'
                        : 'Placeholder'}
                    </Badge>
                    <Badge
                      variant={
                        contactInfo.phones.some((p) =>
                          isVerifiedContactEntry(p),
                        )
                          ? 'success'
                          : 'warning'
                      }
                    >
                      Telephone:{' '}
                      {contactInfo.phones.some((p) => isVerifiedContactEntry(p))
                        ? 'Verified'
                        : 'Placeholder'}
                    </Badge>
                    <Badge
                      variant={
                        isVerifiedContactEntry(contactInfo.whatsappNumber)
                          ? 'success'
                          : 'warning'
                      }
                    >
                      WhatsApp:{' '}
                      {isVerifiedContactEntry(contactInfo.whatsappNumber)
                        ? 'Verified'
                        : 'Placeholder'}
                    </Badge>
                    <Badge
                      variant={
                        isVerifiedContactEntry(contactInfo.email) &&
                        isValidEmailAddress(contactInfo.email)
                          ? 'success'
                          : 'warning'
                      }
                    >
                      Email:{' '}
                      {isVerifiedContactEntry(contactInfo.email) &&
                      isValidEmailAddress(contactInfo.email)
                        ? 'Verified'
                        : 'Placeholder'}
                    </Badge>
                    <Badge
                      variant={
                        isVerifiedContactEntry(contactInfo.officeHours)
                          ? 'success'
                          : 'warning'
                      }
                    >
                      Office Hours:{' '}
                      {isVerifiedContactEntry(contactInfo.officeHours)
                        ? 'Verified'
                        : 'Placeholder'}
                    </Badge>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="contact-address">Street Address *</Label>
                    <textarea
                      id="contact-address"
                      rows={2}
                      className={TEXTAREA_CLASSES}
                      value={contactInfo.address}
                      onChange={(e) =>
                        setContactInfo((prev) => ({
                          ...prev,
                          address: e.target.value,
                        }))
                      }
                      required
                      maxLength={400}
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="contact-city">City *</Label>
                      <Input
                        id="contact-city"
                        value={contactInfo.city}
                        onChange={(e) =>
                          setContactInfo((prev) => ({
                            ...prev,
                            city: e.target.value,
                          }))
                        }
                        required
                        maxLength={100}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="contact-district">District *</Label>
                      <Input
                        id="contact-district"
                        value={contactInfo.district}
                        onChange={(e) =>
                          setContactInfo((prev) => ({
                            ...prev,
                            district: e.target.value,
                          }))
                        }
                        required
                        maxLength={100}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="contact-state">State *</Label>
                      <Input
                        id="contact-state"
                        value={contactInfo.state}
                        onChange={(e) =>
                          setContactInfo((prev) => ({
                            ...prev,
                            state: e.target.value,
                          }))
                        }
                        required
                        maxLength={100}
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label>Telephone Numbers *</Label>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={contactInfo.phones.length >= 10}
                        onClick={() =>
                          setContactInfo((prev) => ({
                            ...prev,
                            phones: [...prev.phones, ''],
                          }))
                        }
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Add Phone</span>
                      </Button>
                    </div>
                    <div className="space-y-2">
                      {contactInfo.phones.map((phone, index) => (
                        <div key={index} className="flex items-center gap-2">
                          <Input
                            value={phone}
                            placeholder="+91 ..."
                            maxLength={50}
                            onChange={(e) =>
                              setContactInfo((prev) => ({
                                ...prev,
                                phones: prev.phones.map((item, i) =>
                                  i === index ? e.target.value : item,
                                ),
                              }))
                            }
                          />
                          {contactInfo.phones.length > 1 ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-10 w-10 shrink-0"
                              aria-label="Remove phone number"
                              onClick={() =>
                                setContactInfo((prev) => ({
                                  ...prev,
                                  phones: prev.phones.filter(
                                    (_, i) => i !== index,
                                  ),
                                }))
                              }
                            >
                              <Trash2
                                className="h-4 w-4 text-[#991B1B]"
                                aria-hidden="true"
                              />
                            </Button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="contact-whatsapp">
                        WhatsApp Number *
                      </Label>
                      <Input
                        id="contact-whatsapp"
                        placeholder="+91 ..."
                        value={contactInfo.whatsappNumber}
                        onChange={(e) =>
                          setContactInfo((prev) => ({
                            ...prev,
                            whatsappNumber: e.target.value,
                          }))
                        }
                        required
                        maxLength={80}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="contact-email">Official Email *</Label>
                      <Input
                        id="contact-email"
                        placeholder="contact@bolpurshantifoundation.org"
                        value={contactInfo.email}
                        onChange={(e) =>
                          setContactInfo((prev) => ({
                            ...prev,
                            email: e.target.value,
                          }))
                        }
                        required
                        maxLength={255}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="contact-hours">Office Hours *</Label>
                      <Input
                        id="contact-hours"
                        placeholder="Mon–Sat, 9:00 AM – 6:00 PM"
                        value={contactInfo.officeHours}
                        onChange={(e) =>
                          setContactInfo((prev) => ({
                            ...prev,
                            officeHours: e.target.value,
                          }))
                        }
                        required
                        maxLength={200}
                      />
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="contact-maps-link">
                        Google Maps Link (optional)
                      </Label>
                      <Input
                        id="contact-maps-link"
                        type="url"
                        placeholder="https://maps.google.com/..."
                        value={contactInfo.googleMapsLink}
                        onChange={(e) =>
                          setContactInfo((prev) => ({
                            ...prev,
                            googleMapsLink: e.target.value,
                          }))
                        }
                        maxLength={500}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="contact-maps-embed">
                        Google Maps Embed URL (optional)
                      </Label>
                      <Input
                        id="contact-maps-embed"
                        type="url"
                        placeholder="https://www.google.com/maps/embed?..."
                        value={contactInfo.googleMapsEmbedUrl}
                        onChange={(e) =>
                          setContactInfo((prev) => ({
                            ...prev,
                            googleMapsEmbedUrl: e.target.value,
                          }))
                        }
                        maxLength={500}
                      />
                    </div>
                  </div>
                </div>
              ) : null}

              {activeTab === 'social_links' ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  {(
                    [
                      ['facebook', 'Facebook Page URL'],
                      ['instagram', 'Instagram Profile URL'],
                      ['youtube', 'YouTube Channel URL'],
                      ['linkedin', 'LinkedIn Page URL'],
                    ] as const
                  ).map(([field, label]) => (
                    <div key={field} className="space-y-1.5">
                      <Label htmlFor={`social-${field}`}>{label}</Label>
                      <Input
                        id={`social-${field}`}
                        type="url"
                        placeholder="https://..."
                        value={socialLinks[field] ?? ''}
                        onChange={(e) =>
                          setSocialLinks((prev) => ({
                            ...prev,
                            [field]: e.target.value || null,
                          }))
                        }
                        maxLength={500}
                      />
                    </div>
                  ))}
                </div>
              ) : null}

              {activeTab === 'seo_defaults' ? (
                <div className="space-y-5">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="seo-default-title">Default Title *</Label>
                      <Input
                        id="seo-default-title"
                        value={seoDefaults.defaultTitle}
                        onChange={(e) =>
                          setSeoDefaults((prev) => ({
                            ...prev,
                            defaultTitle: e.target.value,
                          }))
                        }
                        required
                        maxLength={160}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="seo-title-template">
                        Title Template *
                      </Label>
                      <Input
                        id="seo-title-template"
                        placeholder="%s | Bolpur Shanti Foundation"
                        value={seoDefaults.titleTemplate}
                        onChange={(e) =>
                          setSeoDefaults((prev) => ({
                            ...prev,
                            titleTemplate: e.target.value,
                          }))
                        }
                        required
                        maxLength={120}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="seo-default-desc">
                      Default Meta Description *
                    </Label>
                    <textarea
                      id="seo-default-desc"
                      rows={3}
                      className={TEXTAREA_CLASSES}
                      value={seoDefaults.defaultDescription}
                      onChange={(e) =>
                        setSeoDefaults((prev) => ({
                          ...prev,
                          defaultDescription: e.target.value,
                        }))
                      }
                      required
                      maxLength={320}
                    />
                  </div>

                  <MediaSlotField
                    label="Default Open Graph Share Image"
                    helperText="Used when social platforms preview pages without a page-specific image."
                    mediaId={seoDefaults.ogImageMediaId}
                    previewUrl={mediaPreviewUrls.ogImageMediaId}
                    onPick={() => setPickerTarget('ogImageMediaId')}
                    onClear={() => handleClearMedia('ogImageMediaId')}
                  />
                </div>
              ) : null}

              {activeTab === 'donation_info' ? (
                <div className="space-y-5">
                  <label className="flex items-start gap-3 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3.5 text-sm">
                    <input
                      type="checkbox"
                      checked={donationInfo.enabled}
                      onChange={(e) =>
                        setDonationInfo((prev) => ({
                          ...prev,
                          enabled: e.target.checked,
                        }))
                      }
                      className="mt-0.5 h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B] focus:ring-[#1E5F5B]"
                    />
                    <span>
                      <span className="block font-semibold text-[#1A2423]">
                        Enable Public Support / Donation Information
                      </span>
                      <span className="text-xs text-[#4A5D5B]">
                        Controls whether donation guidance is shown on the
                        public /donate page.
                      </span>
                    </span>
                  </label>

                  <div className="space-y-1.5">
                    <Label htmlFor="donation-intro">
                      Donation Introduction Text *
                    </Label>
                    <textarea
                      id="donation-intro"
                      rows={4}
                      className={TEXTAREA_CLASSES}
                      value={donationInfo.introText}
                      onChange={(e) =>
                        setDonationInfo((prev) => ({
                          ...prev,
                          introText: e.target.value,
                        }))
                      }
                      required
                      maxLength={2000}
                    />
                  </div>

                  <label className="flex items-start gap-3 rounded-lg border border-[#FDE68A] bg-[#FEF3C7]/50 p-3.5 text-sm">
                    <input
                      type="checkbox"
                      checked={donationInfo.bankDetailsAuthorized}
                      onChange={(e) =>
                        setDonationInfo((prev) => ({
                          ...prev,
                          bankDetailsAuthorized: e.target.checked,
                        }))
                      }
                      className="mt-0.5 h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B] focus:ring-[#1E5F5B]"
                    />
                    <span>
                      <span className="flex items-center gap-1.5 font-semibold text-[#92400E]">
                        <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                        Bank Transfer Details Officially Authorised
                      </span>
                      <span className="mt-0.5 block text-xs text-[#78350F]">
                        Keep unchecked unless Bolpur Shanti Foundation has
                        formally verified and approved publishing bank account /
                        UPI details on the website.
                      </span>
                    </span>
                  </label>

                  {donationInfo.bankDetailsAuthorized ? (
                    <div className="grid gap-4 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="bank-account-name">
                          Account Holder Name *
                        </Label>
                        <Input
                          id="bank-account-name"
                          value={bankDraft.accountName}
                          onChange={(e) =>
                            setBankDraft((prev) => ({
                              ...prev,
                              accountName: e.target.value,
                            }))
                          }
                          required
                          maxLength={160}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="bank-account-number">
                          Account Number *
                        </Label>
                        <Input
                          id="bank-account-number"
                          value={bankDraft.accountNumber}
                          onChange={(e) =>
                            setBankDraft((prev) => ({
                              ...prev,
                              accountNumber: e.target.value,
                            }))
                          }
                          required
                          minLength={4}
                          maxLength={60}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="bank-ifsc">IFSC Code *</Label>
                        <Input
                          id="bank-ifsc"
                          value={bankDraft.ifscCode}
                          onChange={(e) =>
                            setBankDraft((prev) => ({
                              ...prev,
                              ifscCode: e.target.value,
                            }))
                          }
                          required
                          minLength={4}
                          maxLength={30}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="bank-name">Bank Name *</Label>
                        <Input
                          id="bank-name"
                          value={bankDraft.bankName}
                          onChange={(e) =>
                            setBankDraft((prev) => ({
                              ...prev,
                              bankName: e.target.value,
                            }))
                          }
                          required
                          maxLength={160}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="bank-branch">Branch (optional)</Label>
                        <Input
                          id="bank-branch"
                          value={bankDraft.branch ?? ''}
                          onChange={(e) =>
                            setBankDraft((prev) => ({
                              ...prev,
                              branch: e.target.value,
                            }))
                          }
                          maxLength={160}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="bank-upi">UPI ID (optional)</Label>
                        <Input
                          id="bank-upi"
                          value={bankDraft.upiId ?? ''}
                          onChange={(e) =>
                            setBankDraft((prev) => ({
                              ...prev,
                              upiId: e.target.value,
                            }))
                          }
                          maxLength={120}
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <MediaSlotField
                          label="UPI QR Code Image (optional)"
                          helperText="Upload or choose a verified UPI QR code image. Displayed below UPI ID on /donate; if left empty while UPI ID is provided, a UPI QR code is generated automatically."
                          mediaId={bankDraft.upiQrMediaId ?? null}
                          previewUrl={mediaPreviewUrls.upiQrMediaId}
                          onPick={() => setPickerTarget('upiQrMediaId')}
                          onClear={() => handleClearMedia('upiQrMediaId')}
                        />
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {activeTab === 'announcement_banner' ? (
                <div className="space-y-5">
                  <label className="flex items-start gap-3 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3.5 text-sm">
                    <input
                      type="checkbox"
                      checked={announcementBanner.enabled}
                      onChange={(e) =>
                        setAnnouncementBanner((prev) => ({
                          ...prev,
                          enabled: e.target.checked,
                        }))
                      }
                      className="mt-0.5 h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B] focus:ring-[#1E5F5B]"
                    />
                    <span>
                      <span className="block font-semibold text-[#1A2423]">
                        Display Announcement Banner on Public Website
                      </span>
                      <span className="text-xs text-[#4A5D5B]">
                        Shows a dismissible highlight bar at the top of every
                        public page.
                      </span>
                    </span>
                  </label>

                  <div className="space-y-1.5">
                    <Label htmlFor="banner-text">Banner Message</Label>
                    <textarea
                      id="banner-text"
                      rows={3}
                      className={TEXTAREA_CLASSES}
                      placeholder="e.g., Family support & awareness camp this Saturday at Bolpur campus."
                      value={announcementBanner.text}
                      onChange={(e) =>
                        setAnnouncementBanner((prev) => ({
                          ...prev,
                          text: e.target.value,
                        }))
                      }
                      maxLength={500}
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="banner-cta-label">
                        CTA Button Label (optional)
                      </Label>
                      <Input
                        id="banner-cta-label"
                        placeholder="e.g., Learn More"
                        value={announcementBanner.ctaLabel ?? ''}
                        onChange={(e) =>
                          setAnnouncementBanner((prev) => ({
                            ...prev,
                            ctaLabel: e.target.value || null,
                          }))
                        }
                        maxLength={80}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="banner-cta-url">
                        CTA URL or Relative Path (optional)
                      </Label>
                      <Input
                        id="banner-cta-url"
                        placeholder="/announcements or https://..."
                        value={announcementBanner.ctaUrl ?? ''}
                        onChange={(e) =>
                          setAnnouncementBanner((prev) => ({
                            ...prev,
                            ctaUrl: e.target.value || null,
                          }))
                        }
                        maxLength={500}
                      />
                    </div>
                  </div>

                  <MediaSlotField
                    label="Banner Background Image (optional)"
                    helperText="The selected image fills the banner background. The opacity control below adjusts its visibility while the text stays readable."
                    mediaId={announcementBanner.backgroundImageMediaId ?? null}
                    previewUrl={mediaPreviewUrls.backgroundImageMediaId}
                    onPick={() => setPickerTarget('backgroundImageMediaId')}
                    onClear={() => handleClearMedia('backgroundImageMediaId')}
                  />

                  <div className="space-y-2 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-4">
                    <div className="flex items-center justify-between gap-3 text-sm font-medium text-[#1A2423]">
                      <Label htmlFor="announcement-image-opacity">
                        Background Image Opacity
                      </Label>
                      <span className="font-mono text-[#1E5F5B] tabular-nums">
                        {announcementBanner.backgroundImageOpacity ?? 25}%
                      </span>
                    </div>
                    <input
                      id="announcement-image-opacity"
                      type="range"
                      min={0}
                      max={60}
                      step={1}
                      value={announcementBanner.backgroundImageOpacity ?? 25}
                      onChange={(e) =>
                        setAnnouncementBanner((prev) => ({
                          ...prev,
                          backgroundImageOpacity: Number(e.target.value),
                        }))
                      }
                      className="h-2 w-full cursor-pointer accent-[#1E5F5B]"
                    />
                    <p className="text-xs leading-relaxed text-[#4A5D5B]">
                      0% hides the image; higher values show more detail. The
                      default is 25%.
                    </p>
                  </div>
                </div>
              ) : null}

              {activeTab === 'site_availability' && isSuperAdmin ? (
                <div className="space-y-5">
                  <div
                    className={cn(
                      'flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between',
                      siteAvailability.maintenanceMode
                        ? 'border-[#FCA5A5] bg-[#FEF2F2]'
                        : 'border-[#A7F3D0] bg-[#ECFDF5]',
                    )}
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-[#1A2423]">
                          Public Website Status
                        </span>
                        <Badge
                          variant={
                            siteAvailability.maintenanceMode
                              ? 'danger'
                              : 'success'
                          }
                        >
                          {siteAvailability.maintenanceMode
                            ? 'OFF · Maintenance Mode'
                            : 'ON · Live to Public'}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-[#4A5D5B]">
                        {siteAvailability.maintenanceMode
                          ? 'Visitors will see the calm Maintenance page with verified contact links, and online enquiries are paused (HTTP 503). /admin, /api/v1/health, and signed Draft Preview remain active.'
                          : 'The public website and online enquiry form are open to all visitors.'}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant={
                        siteAvailability.maintenanceMode ? 'default' : 'outline'
                      }
                      className={cn(
                        !siteAvailability.maintenanceMode &&
                          'border-[#DC2626] text-[#991B1B] hover:bg-[#FEF2F2]',
                      )}
                      onClick={() =>
                        setSiteAvailability((prev) => ({
                          ...prev,
                          maintenanceMode: !prev.maintenanceMode,
                        }))
                      }
                    >
                      <Power className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {siteAvailability.maintenanceMode
                          ? 'Switch Website ON'
                          : 'Switch Website OFF'}
                      </span>
                    </Button>
                  </div>

                  <div className="rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3.5 text-xs text-[#4A5D5B]">
                    <p className="font-semibold text-[#1A2423]">
                      What stays unaffected when OFF (Maintenance Mode):
                    </p>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4">
                      <li>
                        Admin Portal (<code>/admin</code>) and all staff
                        workflows
                      </li>
                      <li>
                        Health endpoint (<code>/api/v1/health</code>) and{' '}
                        <code>db-keepalive.yml</code>
                      </li>
                      <li>
                        Signed Admin Draft Preview (inspect updates before going
                        live)
                      </li>
                      <li>
                        All PostgreSQL data, media assets, PDF invoices, and
                        backups
                      </li>
                    </ul>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="maintenance-title">
                      Maintenance Page Heading
                    </Label>
                    <Input
                      id="maintenance-title"
                      required
                      maxLength={160}
                      value={siteAvailability.title}
                      onChange={(e) =>
                        setSiteAvailability((prev) => ({
                          ...prev,
                          title: e.target.value,
                        }))
                      }
                      placeholder="Website Temporarily Under Maintenance"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="maintenance-message">
                      Public Message (shown to visitors)
                    </Label>
                    <textarea
                      id="maintenance-message"
                      rows={3}
                      maxLength={1000}
                      className={TEXTAREA_CLASSES}
                      value={siteAvailability.message}
                      onChange={(e) =>
                        setSiteAvailability((prev) => ({
                          ...prev,
                          message: e.target.value,
                        }))
                      }
                      placeholder="Explain briefly that updates are underway and the centre remains reachable by phone/email."
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="maintenance-expected-back">
                      Expected Back Note (optional)
                    </Label>
                    <Input
                      id="maintenance-expected-back"
                      maxLength={160}
                      value={siteAvailability.expectedBack ?? ''}
                      onChange={(e) =>
                        setSiteAvailability((prev) => ({
                          ...prev,
                          expectedBack: e.target.value || null,
                        }))
                      }
                      placeholder="e.g., Back online today around 6:00 PM IST"
                    />
                  </div>

                  {confirmOfflineOpen ? (
                    <div
                      role="alertdialog"
                      aria-label="Confirm taking public website offline"
                      className="rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] p-4"
                    >
                      <p className="text-sm font-semibold text-[#991B1B]">
                        Confirm: Take the Public Website Offline?
                      </p>
                      <p className="mt-1 text-xs text-[#7F1D1D]">
                        Public visitors will immediately see the Maintenance
                        page and online enquiries will return HTTP 503. You can
                        turn it back ON here anytime.
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          disabled={saving}
                          className="bg-[#DC2626] text-white hover:bg-[#B91C1C]"
                          onClick={() => void commitSave()}
                        >
                          {saving
                            ? 'Applying...'
                            : 'Yes, Turn Public Website OFF'}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={saving}
                          onClick={() => setConfirmOfflineOpen(false)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="flex items-center justify-end border-t border-[#F1F5F9] pt-4">
                <Button type="submit" disabled={saving}>
                  <Save className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {saving ? 'Saving...' : `Save ${activeTabMeta.label}`}
                  </span>
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      <MediaPickerModal
        open={pickerTarget !== null}
        onClose={() => setPickerTarget(null)}
        onSelect={handleSelectMedia}
        selectedMediaId={
          pickerTarget === 'logoMediaId'
            ? siteIdentity.logoMediaId
            : pickerTarget === 'faviconMediaId'
              ? siteIdentity.faviconMediaId
              : pickerTarget === 'authoritySignatureMediaId'
                ? (siteIdentity.authoritySignatureMediaId ?? null)
                : pickerTarget === 'documentWatermarkMediaId'
                  ? (siteIdentity.documentWatermarkMediaId ?? null)
                  : pickerTarget === 'siteBackgroundDesktopMediaId'
                    ? (siteIdentity.backgroundImageDesktopMediaId ??
                      siteIdentity.backgroundImageMediaId ??
                      null)
                    : pickerTarget === 'siteBackgroundMobileMediaId'
                      ? (siteIdentity.backgroundImageMobileMediaId ?? null)
                      : pickerTarget === 'upiQrMediaId'
                        ? (bankDraft.upiQrMediaId ?? null)
                        : pickerTarget === 'backgroundImageMediaId'
                          ? (announcementBanner.backgroundImageMediaId ?? null)
                          : seoDefaults.ogImageMediaId
        }
        defaultCategory={
          pickerTarget === 'upiQrMediaId'
            ? 'general'
            : pickerTarget === 'backgroundImageMediaId'
              ? 'announcements'
              : pickerTarget === 'siteBackgroundDesktopMediaId'
                ? 'backgrounds'
                : pickerTarget === 'siteBackgroundMobileMediaId'
                  ? 'backgrounds-mobile'
                  : 'brand'
        }
        title="Select Asset from Media Library"
      />
    </div>
  );
}

interface MediaSlotFieldProps {
  label: string;
  helperText: string;
  mediaId: string | null;
  previewUrl: string | null;
  onPick: () => void;
  onClear: () => void;
}

function MediaSlotField({
  label,
  helperText,
  mediaId,
  previewUrl,
  onPick,
  onClear,
}: MediaSlotFieldProps) {
  return (
    <div className="min-w-0 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1 basis-[160px]">
          <p className="break-words text-sm font-medium text-[#1A2423]">{label}</p>
          <p className="mt-0.5 break-words text-xs text-[#4A5D5B]">{helperText}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={onPick}>
            <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{mediaId ? 'Change' : 'Select'}</span>
          </Button>
          {mediaId ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onClear}
              aria-label={`Clear ${label}`}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </div>

      {mediaId ? (
        <div className="mt-3 flex min-w-0 items-center gap-3 rounded-md border border-[#D8E3E1] bg-white p-2">
          {previewUrl ? (
            <img
              src={previewUrl}
              alt={label}
              className="h-12 w-12 shrink-0 rounded border border-[#D8E3E1] bg-[#F8FAF9] object-contain"
            />
          ) : null}
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-[#4A5D5B]">
            ID: {mediaId}
          </span>
        </div>
      ) : (
        <p className="mt-2.5 text-xs text-[#7A8C89]">
          No media asset selected.
        </p>
      )}
    </div>
  );
}
