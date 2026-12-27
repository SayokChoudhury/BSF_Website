import { Suspense } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, BadgeCheck, UserRound, Users } from "lucide-react";
import { BackendFallbackCard } from "@/components/shared/BackendFallbackCard";
import { deferPrerenderOnOffline, getCachedStaff } from "@/lib/cms-data";
import { getPublicSettings } from "@/lib/public-settings";
import { mediaFocusStyle } from "@/lib/media-focus";
import { buildPageMetadata } from "@/lib/seo";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicSettings();
  return buildPageMetadata({
    title: "Our Team",
    description:
      "Meet the authorised care team, counsellors, and leadership supporting individuals and families at Bolpur Shanti Foundation.",
    path: "/team",
    settings,
  });
}

async function TeamContent() {
  const staffResult = await getCachedStaff();
  const isOffline = !staffResult.ok && staffResult.isOffline;
  await deferPrerenderOnOffline(isOffline);
  const staffMembers = staffResult.ok ? staffResult.data : [];

  return (
    <div className="mx-auto max-w-[1200px] space-y-10 px-4 py-12 sm:px-6 lg:px-10">
      {isOffline ? (
        <BackendFallbackCard
          title="Team directory is temporarily unavailable"
          description="We are unable to load our staff profiles right now. Please try again shortly or reach out via our enquiry form."
        />
      ) : staffMembers.length === 0 ? (
        <div className="rounded-xl border border-[#D8E3E1] bg-white p-8 text-center">
          <p className="text-base font-medium text-[#1A2423]">
            Verified team profiles will be published here once approved in the
            Admin Portal.
          </p>
          <p className="mt-2 text-sm text-[#4A5D5B]">
            Only verified personnel details and approved qualifications are
            displayed publicly.
          </p>
          <div className="mt-5">
            <Link
              href="/enquire"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#1E5F5B] px-5 py-2 text-sm font-semibold text-white hover:bg-[#2A7B76]"
            >
              <span>Submit a Confidential Enquiry</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {staffMembers.map((member) => {
            const showVerifiedQualifications =
              member.qualificationsVerified &&
              Boolean(member.qualifications?.trim());

            return (
              <article
                key={member.id}
                className="flex flex-col overflow-hidden rounded-xl border border-[#D8E3E1] bg-white"
              >
                <div className="relative flex h-60 w-full items-center justify-center overflow-hidden border-b border-[#D8E3E1] bg-[#EEF4F3]">
                  {member.photoMedia ? (
                    <Image
                      src={member.photoMedia.publicUrl}
                      alt={
                        member.photoMedia.altText ||
                        `Portrait of ${member.fullName}`
                      }
                      fill
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                      className="object-cover"
                      style={mediaFocusStyle(member.photoMedia)}
                    />
                  ) : (
                    <UserRound
                      className="h-16 w-16 text-[#1E5F5B]/45"
                      aria-hidden="true"
                    />
                  )}
                </div>

                <div className="flex flex-1 flex-col justify-between p-6">
                  <div className="space-y-3">
                    <div>
                      <h2 className="font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423]">
                        {member.fullName}
                      </h2>
                      <p className="mt-0.5 text-sm font-semibold text-[#1E5F5B]">
                        {member.designation}
                      </p>
                    </div>

                    {showVerifiedQualifications ? (
                      <div className="inline-flex items-center gap-1.5 rounded-full border border-[#B9E9E4] bg-[#EEF4F3] px-3 py-1 text-xs font-semibold text-[#144542]">
                        <BadgeCheck
                          className="h-3.5 w-3.5 shrink-0 text-[#1E5F5B]"
                          aria-hidden="true"
                        />
                        <span>{member.qualifications}</span>
                      </div>
                    ) : null}

                    <p className="text-sm leading-relaxed text-[#4A5D5B]">
                      {member.bio}
                    </p>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* CTA */}
      <section className="rounded-xl border border-[#D8E3E1] bg-[#EEF4F3] p-6 sm:p-8">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl space-y-1.5">
            <h2 className="font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423]">
              Speak with our care &amp; counselling team
            </h2>
            <p className="text-sm leading-relaxed text-[#4A5D5B]">
              Reach out confidentially to arrange a preliminary discussion or
              learn how our Bolpur centre supports individuals and families.
            </p>
          </div>
          <Link
            href="/enquire"
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg bg-[#1E5F5B] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2A7B76]"
          >
            <span>Enquire Confidentially</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </section>
    </div>
  );
}

function TeamFallback() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 lg:px-10">
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        <div className="h-80 animate-pulse rounded-xl bg-[#EEF4F3]" />
        <div className="h-80 animate-pulse rounded-xl bg-[#EEF4F3]" />
        <div className="h-80 animate-pulse rounded-xl bg-[#EEF4F3]" />
      </div>
    </div>
  );
}

export default function TeamPage() {
  return (
    <div>
      <section className="border-b border-[#D8E3E1]/80 bg-gradient-to-b from-[#EEF4F3]/35 to-[#F8FAF9]/15">
        <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10">
          <div className="max-w-3xl space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-white px-3.5 py-1 text-xs font-semibold text-[#144542]">
              <Users className="h-3.5 w-3.5 text-[#1E5F5B]" aria-hidden="true" />
              <span>Authorised Personnel</span>
            </span>

            <h1 className="font-[family-name:var(--font-plus-jakarta)] text-3xl font-bold tracking-tight text-[#1A2423] sm:text-4xl">
              Our Care &amp; Support Team
            </h1>

            <p className="max-w-[65ch] text-base leading-relaxed text-[#4A5D5B] sm:text-lg">
              Dedicated counsellors, coordinators, and care staff committed to
              dignified rehabilitation and family support.
            </p>
          </div>
        </div>
      </section>

      <Suspense fallback={<TeamFallback />}>
        <TeamContent />
      </Suspense>
    </div>
  );
}
