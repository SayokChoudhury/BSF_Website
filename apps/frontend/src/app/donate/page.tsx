import { Suspense } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import { HeartHandshake, Landmark, ShieldAlert, ShieldCheck } from "lucide-react";
import QRCode from "qrcode";
import { EnquiryForm } from "@/components/forms/EnquiryForm";
import { BackendFallbackCard } from "@/components/shared/BackendFallbackCard";
import {
  deferPrerenderOnOffline,
  getCachedPage,
  getPageWithOptionalDraft,
  getSectionString,
  indexVisibleSections,
} from "@/lib/cms-data";
import { getOptionalPreviewToken } from "@/lib/preview-server";
import { getPublicSettings } from "@/lib/public-settings";
import { buildPageMetadata } from "@/lib/seo";

export async function generateMetadata(): Promise<Metadata> {
  const [settings, donateResult] = await Promise.all([
    getPublicSettings(),
    getCachedPage("donate"),
  ]);
  const page = donateResult.ok ? donateResult.data : null;

  return buildPageMetadata({
    title: page?.seoTitle ?? "Support & Donations",
    description:
      page?.seoDescription ??
      "Learn how supporters and institutions can connect with Bolpur Shanti Foundation to support rehabilitation and family awareness.",
    path: "/donate",
    settings,
  });
}

async function DonateContent() {
  const previewToken = await getOptionalPreviewToken();
  const [settings, donateResult] = await Promise.all([
    getPublicSettings(),
    getPageWithOptionalDraft("donate", previewToken),
  ]);

  const donatePage = donateResult.ok ? donateResult.data : null;
  const sections = indexVisibleSections(donatePage?.sections);
  const useFallbackSections = donatePage === null;
  const heroSection = sections.get("hero");
  const overviewSection = sections.get("overview");
  const verificationSection = sections.get("verification_notice");
  const enquirySection = sections.get("enquiry_form");

  const showOverview = useFallbackSections || Boolean(overviewSection);
  const showVerification =
    useFallbackSections || Boolean(verificationSection);
  const showEnquiryForm = useFallbackSections || Boolean(enquirySection);
  const showLeftColumn = showOverview || showVerification;

  const { donation_info } = settings;
  const heroBadge = getSectionString(
    heroSection?.bodyJson,
    "badgeText",
    "Institutional Support",
  );
  const heroHeading =
    heroSection?.heading?.trim() ||
    donatePage?.title ||
    `Support ${settings.site_identity.name}`;
  const heroSubheading =
    heroSection?.subheading?.trim() || donation_info.introText;

  const overviewHeading =
    overviewSection?.heading?.trim() || "How Support Helps Recovery";
  const overviewContent = getSectionString(
    overviewSection?.bodyJson,
    "content",
    donation_info.introText,
  );
  const transparencyTitle = getSectionString(
    overviewSection?.bodyJson,
    "transparencyTitle",
    "Transparency & Verification",
  );
  const transparencyText = getSectionString(
    overviewSection?.bodyJson,
    "transparencyText",
    "We do not process unverified online card payments on this website. All contributions are coordinated transparently through authorised foundation channels.",
  );

  const verificationHeading =
    verificationSection?.heading?.trim() || "Direct Contribution Verification";
  const verificationText = getSectionString(
    verificationSection?.bodyJson,
    "content",
    "Official bank transfer details are shared directly by our authorised office once verified. Please submit the donation enquiry form to connect with our team.",
  );
  const authorizedBankHeading = getSectionString(
    verificationSection?.bodyJson,
    "authorizedHeading",
    "Authorised Bank Transfer Details",
  );

  const enquiryHeading =
    enquirySection?.heading?.trim() || "Donation & Support Enquiry";
  const enquiryDescription =
    enquirySection?.subheading?.trim() ||
    "Share your contact details if you would like to support our awareness camps, facility upkeep, or community programmes.";

  const showAuthorizedBankDetails =
    donation_info.enabled &&
    donation_info.bankDetailsAuthorized &&
    donation_info.bankDetails !== null;

  const bankDetails = showAuthorizedBankDetails ? donation_info.bankDetails : null;
  const upiId = bankDetails?.upiId?.trim() || "";
  const uploadedUpiQrUrl = bankDetails?.upiQrImageUrl?.trim() || null;

  let generatedUpiQrDataUrl: string | null = null;
  if (bankDetails && !uploadedUpiQrUrl && upiId) {
    const upiUri = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(bankDetails.accountName.trim())}&cu=INR`;
    try {
      generatedUpiQrDataUrl = await QRCode.toDataURL(upiUri, {
        width: 192,
        margin: 2,
        color: {
          dark: "#144542",
          light: "#FFFFFF",
        },
      });
    } catch {
      generatedUpiQrDataUrl = null;
    }
  }
  const activeUpiQrSrc = uploadedUpiQrUrl || generatedUpiQrDataUrl;

  const isOffline = !donateResult.ok && donateResult.isOffline;
  await deferPrerenderOnOffline(isOffline);

  return (
    <div className="bg-[#F8FAF9]">
      {/* Hero */}
      <section className="border-b border-[#D8E3E1]/80 bg-gradient-to-b from-[#EEF4F3]/60 to-[#F8FAF9]/40 backdrop-blur-[1px]">
        <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10">
          <div className="max-w-3xl space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
              <HeartHandshake
                className="h-3.5 w-3.5 text-[#1E5F5B]"
                aria-hidden="true"
              />
              <span>{heroBadge}</span>
            </span>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl">
              {heroHeading}
            </h1>

            <p className="max-w-[65ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              {heroSubheading}
            </p>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-[1200px] space-y-10 px-4 py-12 sm:px-6 lg:px-10">
        {isOffline ? (
          <BackendFallbackCard
            title="Live support configuration is temporarily unavailable"
            description="You can submit a donation or institutional support enquiry below and our Bolpur office will follow up directly."
          />
        ) : null}

        <div className="grid gap-8 lg:grid-cols-12">
          {/* Donation Info & Authorised Bank Details */}
          {showLeftColumn ? (
            <div className="space-y-6 lg:col-span-5">
              {showOverview ? (
                <div className="rounded-xl border border-[#D8E3E1] bg-white p-6 space-y-4">
                  <h2 className="font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423]">
                    {overviewHeading}
                  </h2>
                  <p className="text-sm leading-relaxed text-[#4A5D5B]">
                    {overviewContent}
                  </p>

                  <div className="rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-4 text-xs leading-relaxed text-[#4A5D5B]">
                    <p className="flex items-center gap-1.5 font-semibold text-[#144542]">
                      <ShieldCheck
                        className="h-4 w-4 text-[#1E5F5B]"
                        aria-hidden="true"
                      />
                      <span>{transparencyTitle}</span>
                    </p>
                    <p className="mt-1">{transparencyText}</p>
                  </div>
                </div>
              ) : null}

              {showVerification ? (
                showAuthorizedBankDetails && donation_info.bankDetails ? (
                  <div className="space-y-4 rounded-xl border border-[#B9E9E4] bg-white p-6 text-center">
                    <div className="flex items-center justify-center gap-2 border-b border-[#D8E3E1]/70 pb-3">
                      <Landmark
                        className="h-5 w-5 shrink-0 text-[#1E5F5B]"
                        aria-hidden="true"
                      />
                      <h2 className="font-[family-name:var(--font-plus-jakarta)] text-lg font-bold text-[#1A2423]">
                        {authorizedBankHeading}
                      </h2>
                    </div>

                    <dl className="space-y-3 text-center text-sm">
                      <div className="space-y-0.5">
                        <dt className="text-xs font-semibold uppercase tracking-wide text-[#4A5D5B]">
                          Account Name
                        </dt>
                        <dd className="font-semibold text-[#1A2423]">
                          {donation_info.bankDetails.accountName}
                        </dd>
                      </div>
                      <div className="space-y-0.5">
                        <dt className="text-xs font-semibold uppercase tracking-wide text-[#4A5D5B]">
                          Bank Name
                        </dt>
                        <dd className="text-[#1A2423]">
                          {donation_info.bankDetails.bankName}
                          {donation_info.bankDetails.branch
                            ? ` (${donation_info.bankDetails.branch})`
                            : ""}
                        </dd>
                      </div>
                      <div className="space-y-0.5">
                        <dt className="text-xs font-semibold uppercase tracking-wide text-[#4A5D5B]">
                          Account Number
                        </dt>
                        <dd className="font-mono font-semibold text-[#144542]">
                          {donation_info.bankDetails.accountNumber}
                        </dd>
                      </div>
                      <div className="space-y-0.5">
                        <dt className="text-xs font-semibold uppercase tracking-wide text-[#4A5D5B]">
                          IFSC Code
                        </dt>
                        <dd className="font-mono font-semibold text-[#144542]">
                          {donation_info.bankDetails.ifscCode}
                        </dd>
                      </div>
                      {upiId ? (
                        <div className="space-y-0.5">
                          <dt className="text-xs font-semibold uppercase tracking-wide text-[#4A5D5B]">
                            UPI ID
                          </dt>
                          <dd className="font-mono font-semibold text-[#144542]">
                            {upiId}
                          </dd>
                          {activeUpiQrSrc ? (
                            <dd className="pt-2">
                              <div className="mx-auto inline-flex flex-col items-center rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3">
                                <Image
                                  src={activeUpiQrSrc}
                                  alt={`UPI QR code for ${donation_info.bankDetails.accountName}`}
                                  width={176}
                                  height={176}
                                  unoptimized
                                  className="h-44 w-44 rounded bg-white object-contain p-1"
                                />
                                <span className="mt-2 text-[11px] font-medium text-[#4A5D5B]">
                                  {uploadedUpiQrUrl
                                    ? "Scan with any UPI app to donate"
                                    : "Auto-generated UPI QR code"}
                                </span>
                              </div>
                            </dd>
                          ) : null}
                        </div>
                      ) : uploadedUpiQrUrl ? (
                        <div className="space-y-0.5">
                          <dt className="text-xs font-semibold uppercase tracking-wide text-[#4A5D5B]">
                            UPI QR Code
                          </dt>
                          <dd className="pt-2">
                            <div className="mx-auto inline-flex flex-col items-center rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3">
                              <Image
                                src={uploadedUpiQrUrl}
                                alt={`UPI QR code for ${donation_info.bankDetails.accountName}`}
                                width={176}
                                height={176}
                                unoptimized
                                className="h-44 w-44 rounded bg-white object-contain p-1"
                              />
                              <span className="mt-2 text-[11px] font-medium text-[#4A5D5B]">
                                Scan with any UPI app to donate
                              </span>
                            </div>
                          </dd>
                        </div>
                      ) : null}
                    </dl>
                  </div>
                ) : (
                  <div
                    role="note"
                    className="rounded-xl border border-[#D8E3E1] bg-[#EEF4F3] p-6"
                  >
                    <div className="flex items-start gap-3">
                      <ShieldAlert
                        className="mt-0.5 h-5 w-5 shrink-0 text-[#1E5F5B]"
                        aria-hidden="true"
                      />
                      <div className="space-y-1.5">
                        <h2 className="font-[family-name:var(--font-plus-jakarta)] text-base font-bold text-[#1A2423]">
                          {verificationHeading}
                        </h2>
                        <p className="text-sm leading-relaxed text-[#4A5D5B]">
                          {verificationText}
                        </p>
                      </div>
                    </div>
                  </div>
                )
              ) : null}
            </div>
          ) : null}

          {/* Donation Enquiry Form */}
          {showEnquiryForm ? (
            <div className={showLeftColumn ? "lg:col-span-7" : "lg:col-span-12"}>
              <EnquiryForm
                defaultCategory="DONATION"
                sourcePage="/donate"
                heading={enquiryHeading}
                description={enquiryDescription}
              />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function DonateFallback() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
      <div className="h-96 animate-pulse rounded-xl bg-[#EEF4F3]" />
    </div>
  );
}

export default function DonatePage() {
  return (
    <Suspense fallback={<DonateFallback />}>
      <DonateContent />
    </Suspense>
  );
}
