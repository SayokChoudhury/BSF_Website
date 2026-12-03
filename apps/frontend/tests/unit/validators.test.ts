import { enquiryFormSchema } from "@/lib/validators";

const VALID_BASE = {
  enquirerName: "Anirban Sen",
  relationship: "Brother",
  phone: "+91 98765 43210",
  email: "",
  preferredContactMethod: "PHONE" as const,
  category: "ADMISSION" as const,
  message: "Looking for information on admission steps and family counselling.",
  consentGiven: true,
  website: "",
};

describe("enquiryFormSchema", () => {
  it("accepts valid submission with optional empty email when PHONE is preferred", () => {
    const parsed = enquiryFormSchema.safeParse(VALID_BASE);
    expect(parsed.success).toBe(true);
  });

  it("rejects missing consentGiven or consentGiven=false", () => {
    const parsed = enquiryFormSchema.safeParse({
      ...VALID_BASE,
      consentGiven: false,
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const fields = parsed.error.issues.map((i) => i.path[0]);
      expect(fields).toContain("consentGiven");
    }
  });

  it("validates phone format and digit length bounds", () => {
    expect(
      enquiryFormSchema.safeParse({ ...VALID_BASE, phone: "12345" }).success,
    ).toBe(false);
    expect(
      enquiryFormSchema.safeParse({ ...VALID_BASE, phone: "abc-not-phone" })
        .success,
    ).toBe(false);
    expect(
      enquiryFormSchema.safeParse({ ...VALID_BASE, phone: "9876543210" })
        .success,
    ).toBe(true);
  });

  it("requires valid email when EMAIL is chosen as preferredContactMethod", () => {
    const missingEmail = enquiryFormSchema.safeParse({
      ...VALID_BASE,
      preferredContactMethod: "EMAIL",
      email: "",
    });
    expect(missingEmail.success).toBe(false);
    if (!missingEmail.success) {
      expect(missingEmail.error.issues[0]?.path).toContain("email");
    }

    const validEmail = enquiryFormSchema.safeParse({
      ...VALID_BASE,
      preferredContactMethod: "EMAIL",
      email: "anirban@example.com",
    });
    expect(validEmail.success).toBe(true);
  });

  it("enforces minimum name and message lengths", () => {
    expect(
      enquiryFormSchema.safeParse({ ...VALID_BASE, enquirerName: "A" }).success,
    ).toBe(false);
    expect(
      enquiryFormSchema.safeParse({ ...VALID_BASE, message: "Hi" }).success,
    ).toBe(false);
  });
});
