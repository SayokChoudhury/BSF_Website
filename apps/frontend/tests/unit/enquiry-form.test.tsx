import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EnquiryForm } from "@/components/forms/EnquiryForm";
import * as apiClient from "@/lib/api-client";

describe("EnquiryForm", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders accessible fields, shows aria-describedby errors on invalid submit, and prevents double-submit while submitting", async () => {
    const user = userEvent.setup();

    let resolveSubmit!: (
      value: Awaited<ReturnType<typeof apiClient.submitPublicEnquiry>>,
    ) => void;
    const submitSpy = vi
      .spyOn(apiClient, "submitPublicEnquiry")
      .mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveSubmit = resolve;
          }),
      );

    render(<EnquiryForm />);

    // Submitting empty form triggers accessible inline validation errors
    const submitButton = screen.getByRole("button", { name: /submit enquiry/i });
    await user.click(submitButton);

    const nameInput = screen.getByLabelText(/your name/i);
    await waitFor(() => {
      expect(nameInput).toHaveAttribute("aria-invalid", "true");
    });
    expect(nameInput).toHaveAttribute("aria-describedby", "enquiry-name-error");
    expect(screen.getByText(/please enter your name/i)).toBeInTheDocument();
    expect(submitSpy).not.toHaveBeenCalled();

    // Fill valid values and submit
    await user.type(nameInput, "Anirban Sen");
    await user.type(
      screen.getByLabelText(/relationship to person seeking support/i),
      "Brother",
    );
    await user.type(screen.getByLabelText(/phone number/i), "+91 9876543210");
    await user.type(
      screen.getByLabelText(/how can we help/i),
      "Seeking details about admission steps and family counselling.",
    );
    await user.click(
      screen.getByRole("checkbox", {
        name: /i consent to bolpur shanti foundation storing these enquiry details/i,
      }),
    );

    await user.click(submitButton);

    // Button disables while request is in flight (prevents double-submit)
    await waitFor(() => {
      expect(submitSpy).toHaveBeenCalledTimes(1);
    });
    expect(
      screen.getByRole("button", { name: /submitting/i }),
    ).toBeDisabled();

    // Resolve backend 201 receipt -> renders reference code confirmation
    resolveSubmit({
      ok: true,
      status: 201,
      data: {
        referenceCode: "BSF-2026-000123",
        submittedAt: "2026-12-03T10:00:00.000Z",
        message: "Thank you. Your enquiry has been received.",
      },
    });

    await waitFor(() => {
      expect(screen.getByText("BSF-2026-000123")).toBeInTheDocument();
    });
  });
});
