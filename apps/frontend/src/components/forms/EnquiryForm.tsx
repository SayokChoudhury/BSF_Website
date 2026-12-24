"use client";

import * as React from "react";
import Link from "next/link";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertCircle,
  CheckCircle2,
  Lock,
  Send,
  ShieldAlert,
} from "lucide-react";
import { useForm, useWatch } from "react-hook-form";
import { submitPublicEnquiry } from "@/lib/api-client";
import {
  enquiryFormSchema,
  type EnquiryFormValues,
} from "@/lib/validators";
import type {
  ContactMethod,
  EnquiryCategory,
  PublicEnquiryReceipt,
} from "@/types/api";

interface EnquiryFormProps {
  defaultCategory?: EnquiryCategory;
  sourcePage?: string;
  heading?: string;
  description?: string;
}

const CATEGORY_LABELS: ReadonlyArray<{ value: EnquiryCategory; label: string }> =
  [
    { value: "ADMISSION", label: "Admission Guidance" },
    { value: "COUNSELLING", label: "Counselling & Family Support" },
    { value: "GENERAL", label: "General Information" },
    { value: "DONATION", label: "Donation & Institutional Support" },
    { value: "VOLUNTEER", label: "Volunteer & Community Outreach" },
  ];

const CONTACT_METHOD_LABELS: ReadonlyArray<{
  value: ContactMethod;
  label: string;
}> = [
  { value: "PHONE", label: "Phone Call" },
  { value: "WHATSAPP", label: "WhatsApp" },
  { value: "EMAIL", label: "Email" },
];

const RELATIONSHIP_SUGGESTIONS = [
  "Self",
  "Parent / Guardian",
  "Spouse",
  "Sibling",
  "Family Member",
  "Friend / Well-wisher",
  "Social Worker / Doctor",
] as const;

const INPUT_BASE =
  "h-12 w-full rounded-lg border border-[#D8E3E1] bg-white px-3.5 text-sm text-[#1A2423] placeholder:text-[#4A5D5B]/70 focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15";

const INPUT_ERROR =
  "border-[#BA1A1A] focus:border-[#BA1A1A] focus:ring-[#BA1A1A]/15";

export function EnquiryForm({
  defaultCategory = "ADMISSION",
  sourcePage = "/enquire",
  heading = "Confidential Enquiry Form",
  description = "Share basic contact details below and an authorised staff member will reach out respectfully.",
}: EnquiryFormProps) {
  const [receipt, setReceipt] = React.useState<PublicEnquiryReceipt | null>(
    null,
  );
  const [serverError, setServerError] = React.useState<string | null>(null);

  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<EnquiryFormValues>({
    resolver: zodResolver(enquiryFormSchema),
    defaultValues: {
      enquirerName: "",
      relationship: "",
      phone: "",
      email: "",
      preferredContactMethod: "PHONE",
      category: defaultCategory,
      message: "",
      consentGiven: false,
      website: "",
    },
  });

  const preferredMethod = useWatch({
    control,
    name: "preferredContactMethod",
  });

  async function onSubmit(values: EnquiryFormValues) {
    setServerError(null);

    const result = await submitPublicEnquiry({
      enquirerName: values.enquirerName.trim(),
      relationship: values.relationship.trim(),
      phone: values.phone.trim(),
      ...(values.email.trim() ? { email: values.email.trim().toLowerCase() } : {}),
      preferredContactMethod: values.preferredContactMethod,
      category: values.category,
      message: values.message.trim(),
      consentGiven: true,
      sourcePage,
      website: values.website,
    });

    if (!result.ok) {
      if (result.details && result.details.length > 0) {
        for (const issue of result.details) {
          if (
            issue.field === "enquirerName" ||
            issue.field === "relationship" ||
            issue.field === "phone" ||
            issue.field === "email" ||
            issue.field === "preferredContactMethod" ||
            issue.field === "category" ||
            issue.field === "message" ||
            issue.field === "consentGiven"
          ) {
            setError(issue.field, { message: issue.message });
          }
        }
      }
      setServerError(
        result.status === 429
          ? "Too many enquiry attempts from this connection. Please wait a few minutes and try again, or call our office directly."
          : result.message,
      );
      return;
    }

    setReceipt(result.data);
    reset({
      enquirerName: "",
      relationship: "",
      phone: "",
      email: "",
      preferredContactMethod: "PHONE",
      category: defaultCategory,
      message: "",
      consentGiven: false,
      website: "",
    });
  }

  if (receipt) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="rounded-xl border border-[#B9E9E4] bg-white p-6 sm:p-8"
      >
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#EEF4F3] text-[#1E5F5B]">
            <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="space-y-3">
            <h2 className="font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423]">
              Enquiry Received Confidentially
            </h2>
            <p className="text-sm leading-relaxed text-[#4A5D5B]">
              {receipt.message ||
                "Thank you for reaching out. Our authorised staff will contact you via your preferred method."}
            </p>
            <div className="rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] px-4 py-3">
              <p className="text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                Reference Code
              </p>
              <p className="mt-1 font-mono text-lg font-bold text-[#144542]">
                {receipt.referenceCode}
              </p>
              <p className="mt-1 text-xs text-[#4A5D5B]">
                Please keep this reference code handy when following up with our
                office.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setReceipt(null)}
              className="inline-flex min-h-11 items-center rounded-lg border border-[#1E5F5B] bg-white px-4 py-2 text-sm font-semibold text-[#1E5F5B] transition-colors hover:bg-[#EEF4F3]"
            >
              Submit Another Enquiry
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-[#D8E3E1] bg-white p-6 sm:p-8">
      <div className="space-y-2 border-b border-[#D8E3E1] pb-5">
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Private &amp; Confidential</span>
        </div>
        <h2 className="font-[family-name:var(--font-plus-jakarta)] text-2xl font-bold text-[#1A2423]">
          {heading}
        </h2>
        <p className="text-sm leading-relaxed text-[#4A5D5B]">{description}</p>
      </div>

      {/* Mandatory Minimal-Data Privacy Advisory */}
      <div
        role="note"
        className="mt-5 flex items-start gap-2.5 rounded-lg border border-[#FDE68A] bg-[#FEF3C7] px-4 py-3 text-xs leading-relaxed text-[#92400E]"
      >
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          <strong>Privacy Notice:</strong> Please do not share sensitive medical
          records or ID numbers here.
        </p>
      </div>

      {serverError ? (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2.5 rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] px-4 py-3 text-sm text-[#991B1B]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>{serverError}</p>
        </div>
      ) : null}

      <form
        noValidate
        onSubmit={(event) => void handleSubmit(onSubmit)(event)}
        className="mt-6 space-y-5"
      >
        {/* Invisible Spam Honeypot */}
        <div className="sr-only" aria-hidden="true">
          <label htmlFor="enquiry-website">Website</label>
          <input
            id="enquiry-website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            {...register("website")}
          />
        </div>

        <div className="grid items-start gap-5 sm:grid-cols-2">
          {/* Enquirer Name */}
          <div className="space-y-1.5">
            <label
              htmlFor="enquiry-name"
              className="block text-sm font-semibold leading-snug text-[#1A2423] sm:flex sm:min-h-[2.5rem] sm:items-end"
            >
              <span>
                Your Name <span aria-hidden="true">*</span>
              </span>
            </label>
            <input
              id="enquiry-name"
              type="text"
              autoComplete="name"
              placeholder="e.g., Anirban Sen"
              aria-invalid={Boolean(errors.enquirerName)}
              aria-describedby={
                errors.enquirerName ? "enquiry-name-error" : undefined
              }
              className={`${INPUT_BASE} ${errors.enquirerName ? INPUT_ERROR : ""}`}
              {...register("enquirerName")}
            />
            {errors.enquirerName ? (
              <p
                id="enquiry-name-error"
                className="flex items-center gap-1.5 text-xs font-medium text-[#BA1A1A]"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{errors.enquirerName.message}</span>
              </p>
            ) : null}
          </div>

          {/* Relationship */}
          <div className="space-y-1.5">
            <label
              htmlFor="enquiry-relationship"
              className="block text-sm font-semibold leading-snug text-[#1A2423] sm:flex sm:min-h-[2.5rem] sm:items-end"
            >
              <span>
                Relationship to Person Seeking Support{" "}
                <span aria-hidden="true">*</span>
              </span>
            </label>
            <input
              id="enquiry-relationship"
              type="text"
              list="relationship-suggestions"
              placeholder="e.g., Self, Parent, Brother"
              aria-invalid={Boolean(errors.relationship)}
              aria-describedby={
                errors.relationship ? "enquiry-relationship-error" : undefined
              }
              className={`${INPUT_BASE} ${errors.relationship ? INPUT_ERROR : ""}`}
              {...register("relationship")}
            />
            <datalist id="relationship-suggestions">
              {RELATIONSHIP_SUGGESTIONS.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
            {errors.relationship ? (
              <p
                id="enquiry-relationship-error"
                className="flex items-center gap-1.5 text-xs font-medium text-[#BA1A1A]"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{errors.relationship.message}</span>
              </p>
            ) : null}
          </div>
        </div>

        <div className="grid items-start gap-5 sm:grid-cols-2">
          {/* Phone */}
          <div className="space-y-1.5">
            <label
              htmlFor="enquiry-phone"
              className="block text-sm font-semibold leading-snug text-[#1A2423] sm:flex sm:min-h-[2.5rem] sm:items-end"
            >
              <span>
                Phone Number <span aria-hidden="true">*</span>
              </span>
            </label>
            <input
              id="enquiry-phone"
              type="tel"
              autoComplete="tel"
              placeholder="+91 98765 43210"
              aria-invalid={Boolean(errors.phone)}
              aria-describedby={
                errors.phone ? "enquiry-phone-error" : undefined
              }
              className={`${INPUT_BASE} ${errors.phone ? INPUT_ERROR : ""}`}
              {...register("phone")}
            />
            {errors.phone ? (
              <p
                id="enquiry-phone-error"
                className="flex items-center gap-1.5 text-xs font-medium text-[#BA1A1A]"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{errors.phone.message}</span>
              </p>
            ) : null}
          </div>

          {/* Email */}
          <div className="space-y-1.5">
            <label
              htmlFor="enquiry-email"
              className="block text-sm font-semibold leading-snug text-[#1A2423] sm:flex sm:min-h-[2.5rem] sm:items-end"
            >
              <span>
                Email Address{" "}
                {preferredMethod === "EMAIL" ? (
                  <span aria-hidden="true">*</span>
                ) : (
                  <span className="font-normal text-[#4A5D5B]">(optional)</span>
                )}
              </span>
            </label>
            <input
              id="enquiry-email"
              type="email"
              autoComplete="email"
              placeholder="name@example.com"
              aria-invalid={Boolean(errors.email)}
              aria-describedby={
                errors.email ? "enquiry-email-error" : undefined
              }
              className={`${INPUT_BASE} ${errors.email ? INPUT_ERROR : ""}`}
              {...register("email")}
            />
            {errors.email ? (
              <p
                id="enquiry-email-error"
                className="flex items-center gap-1.5 text-xs font-medium text-[#BA1A1A]"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{errors.email.message}</span>
              </p>
            ) : null}
          </div>
        </div>

        <div className="grid items-start gap-5 sm:grid-cols-2">
          {/* Preferred Contact Method */}
          <div className="space-y-1.5">
            <label
              htmlFor="enquiry-contact-method"
              className="block text-sm font-semibold leading-snug text-[#1A2423] sm:flex sm:min-h-[2.5rem] sm:items-end"
            >
              <span>
                Preferred Contact Method <span aria-hidden="true">*</span>
              </span>
            </label>
            <select
              id="enquiry-contact-method"
              aria-invalid={Boolean(errors.preferredContactMethod)}
              aria-describedby={
                errors.preferredContactMethod
                  ? "enquiry-contact-method-error"
                  : undefined
              }
              className={`${INPUT_BASE} ${
                errors.preferredContactMethod ? INPUT_ERROR : ""
              }`}
              {...register("preferredContactMethod")}
            >
              {CONTACT_METHOD_LABELS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {errors.preferredContactMethod ? (
              <p
                id="enquiry-contact-method-error"
                className="flex items-center gap-1.5 text-xs font-medium text-[#BA1A1A]"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{errors.preferredContactMethod.message}</span>
              </p>
            ) : null}
          </div>

          {/* Enquiry Category */}
          <div className="space-y-1.5">
            <label
              htmlFor="enquiry-category"
              className="block text-sm font-semibold leading-snug text-[#1A2423] sm:flex sm:min-h-[2.5rem] sm:items-end"
            >
              <span>
                Enquiry Category <span aria-hidden="true">*</span>
              </span>
            </label>
            <select
              id="enquiry-category"
              aria-invalid={Boolean(errors.category)}
              aria-describedby={
                errors.category ? "enquiry-category-error" : undefined
              }
              className={`${INPUT_BASE} ${errors.category ? INPUT_ERROR : ""}`}
              {...register("category")}
            >
              {CATEGORY_LABELS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {errors.category ? (
              <p
                id="enquiry-category-error"
                className="flex items-center gap-1.5 text-xs font-medium text-[#BA1A1A]"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{errors.category.message}</span>
              </p>
            ) : null}
          </div>
        </div>

        {/* Message */}
        <div className="space-y-1.5">
          <label
            htmlFor="enquiry-message"
            className="block text-sm font-semibold text-[#1A2423]"
          >
            How can we help? <span aria-hidden="true">*</span>
          </label>
          <textarea
            id="enquiry-message"
            rows={4}
            placeholder="Share general questions about admission steps, counselling, or support availability..."
            aria-invalid={Boolean(errors.message)}
            aria-describedby={
              errors.message ? "enquiry-message-error" : "enquiry-message-hint"
            }
            className={`w-full rounded-lg border border-[#D8E3E1] bg-white px-3.5 py-3 text-sm text-[#1A2423] placeholder:text-[#4A5D5B]/70 focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15 ${
              errors.message ? INPUT_ERROR : ""
            }`}
            {...register("message")}
          />
          <p id="enquiry-message-hint" className="text-xs text-[#4A5D5B]">
            Minimum 10 characters. Keep medical histories and ID numbers out of
            this field.
          </p>
          {errors.message ? (
            <p
              id="enquiry-message-error"
              className="flex items-center gap-1.5 text-xs font-medium text-[#BA1A1A]"
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{errors.message.message}</span>
            </p>
          ) : null}
        </div>

        {/* Consent Checkbox */}
        <div className="space-y-2 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-4">
          <label className="flex cursor-pointer items-start gap-3 text-sm text-[#1A2423]">
            <input
              id="enquiry-consent"
              type="checkbox"
              aria-invalid={Boolean(errors.consentGiven)}
              aria-describedby={
                errors.consentGiven ? "enquiry-consent-error" : undefined
              }
              className="mt-0.5 h-5 w-5 shrink-0 rounded border-[#D8E3E1] text-[#1E5F5B] focus:ring-[#1E5F5B]"
              {...register("consentGiven")}
            />
            <span className="leading-relaxed">
              I consent to Bolpur Shanti Foundation storing these enquiry
              details solely so authorised staff can respond to my request, as
              described in the{" "}
              <Link
                href="/privacy-policy"
                className="font-semibold text-[#1E5F5B] underline"
              >
                Privacy Policy
              </Link>
              . <span aria-hidden="true">*</span>
            </span>
          </label>
          {errors.consentGiven ? (
            <p
              id="enquiry-consent-error"
              className="flex items-center gap-1.5 text-xs font-medium text-[#BA1A1A]"
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{errors.consentGiven.message}</span>
            </p>
          ) : null}
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#1E5F5B] px-6 py-3 text-base font-semibold text-white transition-colors hover:bg-[#2A7B76] disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
          <span>{isSubmitting ? "Submitting..." : "Submit Enquiry"}</span>
        </button>
      </form>
    </div>
  );
}
