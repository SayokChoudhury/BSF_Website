import { Mail, MapPin, MessageCircle, Phone, Wrench } from "lucide-react";
import {
  resolveCampusContact,
  resolveContactDetails,
  toTelHref,
} from "@/lib/public-settings";
import type { PublicSettingsPayload } from "@/types/settings";

interface MaintenanceScreenProps {
  settings: PublicSettingsPayload;
}

export function MaintenanceScreen({ settings }: MaintenanceScreenProps) {
  const availability = settings.site_availability;
  const title =
    availability?.title?.trim() || "Website Temporarily Under Maintenance";
  const message =
    availability?.message?.trim() ||
    "We are currently performing brief updates to serve you better. Our rehabilitation centre in Bolpur remains open and reachable by phone or email.";
  const expectedBack = availability?.expectedBack?.trim() || null;

  const contact = resolveContactDetails(settings.contact_info);
  const campus = resolveCampusContact(settings.contact_info);
  const primaryPhoneHref = toTelHref(contact.primaryPhone);
  const hasAnyContact = Boolean(
    contact.primaryPhone || contact.whatsappHref || contact.email,
  );

  return (
    <main
      id="main-content"
      className="relative z-10 flex min-h-screen flex-1 items-center justify-center bg-gradient-to-br from-[#F0F7F6] via-[#F8FAF9] to-[#EEF4F3] px-4 py-12 sm:px-6"
    >
      <div className="w-full max-w-xl rounded-2xl border border-[#D8E3E1] bg-white p-7 text-center shadow-[0_12px_40px_-16px_rgba(20,69,66,0.18)] sm:p-10">
        {settings.site_identity.logoUrl ? (
          <img
            src={settings.site_identity.logoUrl}
            alt={settings.site_identity.name}
            className="mx-auto mb-5 h-16 w-16 rounded-full border border-[#D8E3E1] bg-white object-contain p-1.5"
          />
        ) : (
          <div
            aria-hidden="true"
            className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full border border-[#99F6E4] bg-[#F0FDFA] text-[#1E5F5B]"
          >
            <Wrench className="h-6 w-6" />
          </div>
        )}

        <p className="font-[family-name:var(--font-plus-jakarta)] text-xs font-semibold uppercase tracking-[0.14em] text-[#1E5F5B]">
          {settings.site_identity.name} &middot; Estd.{" "}
          {settings.site_identity.establishedYear}
        </p>

        <h1 className="mt-3 font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold tracking-tight text-[#1A2423] sm:text-3xl">
          {title}
        </h1>

        <p className="mx-auto mt-3 max-w-md whitespace-pre-line text-sm leading-relaxed text-[#4A5D5B] sm:text-base">
          {message}
        </p>

        {expectedBack ? (
          <div className="mx-auto mt-5 inline-flex items-center gap-2 rounded-full border border-[#D8E3E1] bg-[#F4F8F7] px-4 py-1.5 text-xs font-semibold text-[#1E5F5B]">
            <span>Expected back:</span>
            <span className="font-normal text-[#1A2423]">{expectedBack}</span>
          </div>
        ) : null}

        {hasAnyContact ? (
          <div className="mt-8 border-t border-[#E6EFED] pt-6">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#4A5D5B]">
              Need immediate assistance? Reach our Bolpur office
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              {contact.primaryPhone && primaryPhoneHref ? (
                <a
                  href={primaryPhoneHref}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#1E5F5B] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#174A47]"
                >
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  <span>{contact.primaryPhone}</span>
                </a>
              ) : null}
              {contact.whatsappHref ? (
                <a
                  href={contact.whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-lg border border-[#059669] bg-[#ECFDF5] px-4 py-2 text-sm font-semibold text-[#065F46] transition hover:bg-[#D1FAE5]"
                >
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  <span>WhatsApp</span>
                </a>
              ) : null}
              {contact.email ? (
                <a
                  href={`mailto:${contact.email}`}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#D8E3E1] bg-white px-4 py-2 text-sm font-semibold text-[#1A2423] transition hover:bg-[#F8FAF9]"
                >
                  <Mail className="h-4 w-4 text-[#1E5F5B]" aria-hidden="true" />
                  <span>{contact.email}</span>
                </a>
              ) : null}
            </div>
          </div>
        ) : null}

        <p className="mt-6 flex items-center justify-center gap-1.5 text-xs text-[#64748B]">
          <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{campus.address}</span>
        </p>
      </div>
    </main>
  );
}
