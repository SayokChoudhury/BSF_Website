import { z } from "zod";

const PHONE_FORMAT_REGEX = /^\+?[0-9\s\-()]{7,25}$/;

function hasValidDigitCount(rawPhone: string): boolean {
  const digits = rawPhone.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

export const ENQUIRY_CATEGORIES = [
  "ADMISSION",
  "COUNSELLING",
  "GENERAL",
  "DONATION",
  "VOLUNTEER",
] as const;

export const CONTACT_METHODS = ["PHONE", "WHATSAPP", "EMAIL"] as const;

export const enquiryFormSchema = z
  .object({
    enquirerName: z
      .string()
      .trim()
      .min(2, "Please enter your name (at least 2 characters).")
      .max(150, "Name must not exceed 150 characters."),
    relationship: z
      .string()
      .trim()
      .min(2, "Please specify your relationship (e.g., Self, Parent, Brother).")
      .max(80, "Relationship must not exceed 80 characters."),
    phone: z
      .string()
      .trim()
      .min(7, "Please enter a valid phone number.")
      .max(25, "Please enter a valid phone number.")
      .refine(
        (value) => PHONE_FORMAT_REGEX.test(value) && hasValidDigitCount(value),
        { message: "Please enter a valid phone number (7–15 digits)." },
      ),
    email: z
      .string()
      .trim()
      .refine(
        (value) =>
          value === "" || z.email().safeParse(value.toLowerCase()).success,
        { message: "Please enter a valid email address." },
      ),
    preferredContactMethod: z.enum(CONTACT_METHODS, {
      message: "Please select how you prefer to be contacted.",
    }),
    category: z.enum(ENQUIRY_CATEGORIES, {
      message: "Please select an enquiry category.",
    }),
    message: z
      .string()
      .trim()
      .min(10, "Please share a brief message (at least 10 characters).")
      .max(4000, "Message must not exceed 4000 characters."),
    consentGiven: z.boolean().refine((val) => val === true, {
      message:
        "Please confirm your consent so our team may contact you regarding this enquiry.",
    }),
    website: z.string().max(255),
  })
  .refine(
    (data) =>
      data.preferredContactMethod !== "EMAIL" || data.email.trim().length > 0,
    {
      message:
        "Email address is required when Email is your preferred contact method.",
      path: ["email"],
    },
  );

export type EnquiryFormValues = z.infer<typeof enquiryFormSchema>;
