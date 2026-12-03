import { cookies, draftMode } from "next/headers";
import { PREVIEW_TOKEN_COOKIE_NAME } from "@/lib/preview";

/**
 * Returns the short-lived draft preview token cookie if Next.js Draft Mode
 * is enabled for the current request, or null otherwise.
 */
export async function getOptionalPreviewToken(): Promise<string | null> {
  const { isEnabled } = await draftMode();
  if (!isEnabled) {
    return null;
  }
  const cookieStore = await cookies();
  return cookieStore.get(PREVIEW_TOKEN_COOKIE_NAME)?.value ?? null;
}
