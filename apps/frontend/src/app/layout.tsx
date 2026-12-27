import { Suspense } from "react";
import type { Metadata } from "next";
import { draftMode } from "next/headers";
import { Inter, Plus_Jakarta_Sans } from "next/font/google";
import {
  AnnouncementBanner,
  DraftPreviewBanner,
  SiteBackgroundLayer,
  SiteFooter,
  SiteHeader,
  SkipLink,
} from "@/components/layout";
import { MaintenanceScreen } from "@/components/layout/MaintenanceScreen";
import {
  FALLBACK_PUBLIC_SETTINGS,
  getPublicSettings,
  resolveContactDetails,
} from "@/lib/public-settings";
import { buildOrganizationJsonLd, buildPageMetadata } from "@/lib/seo";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-plus-jakarta",
  display: "swap",
});

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-inter",
  display: "swap",
});

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicSettings();
  const base = buildPageMetadata({
    description: settings.seo_defaults.defaultDescription,
    path: "/",
    settings,
  });

  return {
    ...base,
    title: {
      default: settings.seo_defaults.defaultTitle,
      template: settings.seo_defaults.titleTemplate,
    },
  };
}

async function LayoutShell({ children }: { children: React.ReactNode }) {
  const settings = await getPublicSettings();
  const isMaintenance = Boolean(settings.site_availability?.maintenanceMode);
  if (isMaintenance) {
    const { isEnabled: isDraftPreview } = await draftMode();
    if (!isDraftPreview) {
      return <MaintenanceScreen settings={settings} />;
    }
  }
  const contactDetails = resolveContactDetails(settings.contact_info);
  const organizationJsonLd = buildOrganizationJsonLd(settings);

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(organizationJsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <SiteBackgroundLayer
        desktopImageUrl={
          settings.site_identity.backgroundImageDesktopUrl ??
          settings.site_identity.backgroundImageUrl
        }
        mobileImageUrl={settings.site_identity.backgroundImageMobileUrl}
        desktopFocus={
          settings.site_identity.backgroundImageDesktopFocus ??
          settings.site_identity.backgroundImageFocus
        }
        mobileFocus={
          settings.site_identity.backgroundImageMobileFocus ??
          settings.site_identity.backgroundImageDesktopFocus ??
          settings.site_identity.backgroundImageFocus
        }
        opacityPercent={settings.site_identity.backgroundOpacity}
      />
      <DraftPreviewBanner />
      <AnnouncementBanner banner={settings.announcement_banner} />
      <SiteHeader
        siteIdentity={settings.site_identity}
        primaryPhone={contactDetails.primaryPhone}
        locationLabel={contactDetails.regionShort}
      />
      <main id="main-content" className="relative z-10 flex-1">
        {children}
      </main>
      <SiteFooter settings={settings} />
    </>
  );
}

function LayoutShellFallback({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 bg-[#F8FAF9]"
      />
      <header className="sticky top-0 z-40 border-b border-[#D8E3E1]/85 bg-white/88 shadow-[0_1px_12px_-2px_rgba(20,69,66,0.06)] backdrop-blur-md">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-10">
          <div className="py-1">
            <span className="block font-[family-name:var(--font-plus-jakarta)] text-base font-bold tracking-tight text-[#1A2423] sm:text-lg">
              {FALLBACK_PUBLIC_SETTINGS.site_identity.name}
            </span>
            <span className="block text-xs font-medium text-[#4A5D5B]">
              Estd. {FALLBACK_PUBLIC_SETTINGS.site_identity.establishedYear}{" "}
              &middot; Bolpur, Birbhum
            </span>
          </div>
        </div>
      </header>
      <main id="main-content" className="relative z-10 flex-1">
        {children}
      </main>
      <SiteFooter settings={FALLBACK_PUBLIC_SETTINGS} />
    </>
  );
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${plusJakartaSans.variable} ${inter.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-[#F8FAF9] text-[#1A2423]">
        <SkipLink />
        <Suspense fallback={<LayoutShellFallback>{children}</LayoutShellFallback>}>
          <LayoutShell>{children}</LayoutShell>
        </Suspense>
      </body>
    </html>
  );
}
