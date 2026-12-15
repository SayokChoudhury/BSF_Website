import { Suspense } from "react";
import type { Metadata } from "next";
import {
  HomeContactAndCta,
  HomeFacilitiesAndCommunity,
  HomeHeroAndIntro,
  HomeServicesAndApproach,
} from "@/components/sections";
import {
  deferPrerenderOnOffline,
  getCachedAnnouncements,
  getCachedGallery,
  getCachedPage,
  getCachedServices,
  getCachedTestimonials,
  getPageWithOptionalDraft,
  indexVisibleSections,
} from "@/lib/cms-data";
import { getOptionalPreviewToken } from "@/lib/preview-server";
import {
  FALLBACK_PUBLIC_SETTINGS,
  getPublicSettings,
  resolveContactDetails,
} from "@/lib/public-settings";
import { buildPageMetadata } from "@/lib/seo";

export async function generateMetadata(): Promise<Metadata> {
  const [settings, homePageResult] = await Promise.all([
    getPublicSettings(),
    getCachedPage("home"),
  ]);

  const homePage = homePageResult.ok ? homePageResult.data : null;
  return buildPageMetadata({
    title: homePage?.seoTitle ?? settings.seo_defaults.defaultTitle,
    description:
      homePage?.seoDescription ?? settings.seo_defaults.defaultDescription,
    path: "/",
    settings,
  });
}

async function HomeContent() {
  const previewToken = await getOptionalPreviewToken();

  const [
    settings,
    homePageResult,
    servicesResult,
    testimonialsResult,
    announcementsResult,
    galleryResult,
  ] = await Promise.all([
    getPublicSettings(),
    getPageWithOptionalDraft("home", previewToken),
    getCachedServices(),
    getCachedTestimonials(),
    getCachedAnnouncements(3),
    getCachedGallery(),
  ]);

  const homePage = homePageResult.ok ? homePageResult.data : null;
  const sections = indexVisibleSections(homePage?.sections);
  const useFallbackSections = homePage === null;
  const services = servicesResult.ok ? servicesResult.data : [];
  const servicesUnavailable =
    !servicesResult.ok && servicesResult.isOffline;
  const anyOffline =
    (!homePageResult.ok && homePageResult.isOffline) ||
    servicesUnavailable ||
    (!testimonialsResult.ok && testimonialsResult.isOffline) ||
    (!announcementsResult.ok && announcementsResult.isOffline) ||
    (!galleryResult.ok && galleryResult.isOffline);
  await deferPrerenderOnOffline(anyOffline);
  const testimonials = testimonialsResult.ok ? testimonialsResult.data : [];
  const announcements = announcementsResult.ok ? announcementsResult.data : [];
  const galleryItems = galleryResult.ok ? galleryResult.data : [];

  const contactDetails = resolveContactDetails(settings.contact_info);

  return (
    <div className="bg-[#F8FAF9]">
      <HomeHeroAndIntro
        heroSection={sections.get("hero")}
        introSection={sections.get("introduction")}
        missionVisionSection={sections.get("mission_vision")}
        showHero={useFallbackSections || sections.has("hero")}
        showIntro={useFallbackSections || sections.has("introduction")}
        showMissionVision={
          useFallbackSections || sections.has("mission_vision")
        }
        establishedYear={settings.site_identity.establishedYear}
        regionFull={contactDetails.regionFull}
      />

      <HomeServicesAndApproach
        services={services}
        servicesUnavailable={servicesUnavailable}
        servicesSection={sections.get("services_overview")}
        whyChooseUsSection={sections.get("why_choose_us")}
        awarenessSection={sections.get("awareness_info")}
        showServices={useFallbackSections || sections.has("services_overview")}
        showWhyChooseUs={useFallbackSections || sections.has("why_choose_us")}
        showAwareness={useFallbackSections || sections.has("awareness_info")}
      />

      <HomeFacilitiesAndCommunity
        facilitiesSection={sections.get("facilities")}
        activitiesSection={sections.get("activities")}
        testimonialsSection={sections.get("testimonials")}
        announcementsSection={sections.get("announcements")}
        showFacilities={useFallbackSections || sections.has("facilities")}
        showActivities={useFallbackSections || sections.has("activities")}
        showTestimonials={useFallbackSections || sections.has("testimonials")}
        showAnnouncements={useFallbackSections || sections.has("announcements")}
        galleryItems={galleryItems}
        testimonials={testimonials}
        announcements={announcements}
      />

      <HomeContactAndCta
        contactInfo={settings.contact_info}
        contactSection={sections.get("contact_summary")}
        ctaSection={sections.get("cta")}
        showContact={useFallbackSections || sections.has("contact_summary")}
        showCta={useFallbackSections || sections.has("cta")}
      />
    </div>
  );
}

function HomeFallbackShell() {
  return (
    <div className="bg-[#F8FAF9]">
      <HomeHeroAndIntro
        establishedYear={FALLBACK_PUBLIC_SETTINGS.site_identity.establishedYear}
      />
      <HomeServicesAndApproach
        services={[]}
        servicesUnavailable={false}
      />
      <HomeContactAndCta
        contactInfo={FALLBACK_PUBLIC_SETTINGS.contact_info}
      />
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<HomeFallbackShell />}>
      <HomeContent />
    </Suspense>
  );
}
