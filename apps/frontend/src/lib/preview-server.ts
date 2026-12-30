import { cookies, draftMode } from "next/headers";
import { getServerEnv } from "@/lib/env";
import {
  PREVIEW_TOKEN_COOKIE_NAME,
  type PreviewEntityType,
  verifySignedPreviewToken,
} from "@/lib/preview";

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

/**
 * Returns the draft preview token cookie only when it is validly signed and
 * scoped to the exact requested entity type and slug.
 */
export async function getOptionalPreviewTokenForEntity(
  entityType: PreviewEntityType,
  slug: string,
): Promise<string | null> {
  const token = await getOptionalPreviewToken();
  if (!token) {
    return null;
  }
  let previewSecret: string;
  try {
    previewSecret = getServerEnv().PREVIEW_SECRET;
  } catch {
    return null;
  }
  const verified = verifySignedPreviewToken(token, previewSecret, {
    entityType,
    slug,
  });
  return verified ? token : null;
}
