import { draftMode } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { PREVIEW_TOKEN_COOKIE_NAME } from "@/lib/preview";

function sanitizeRedirectPath(
  rawPath: FormDataEntryValue | string | null,
  requestUrl: string,
): string {
  if (typeof rawPath !== "string") {
    return "/";
  }
  const trimmed = rawPath.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /[\x00-\x1f\x7f]/.test(trimmed)
  ) {
    return "/";
  }
  try {
    const base = new URL(requestUrl);
    const parsed = new URL(trimmed, base);
    if (parsed.origin !== base.origin) {
      return "/";
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/";
  }
}

async function disableDraftAndRedirect(
  request: NextRequest,
  targetPath: string,
  statusCode: 303 | 307,
) {
  const draft = await draftMode();
  draft.disable();

  const redirectUrl = new URL(targetPath, request.url);
  const response = NextResponse.redirect(redirectUrl, { status: statusCode });
  response.cookies.delete(PREVIEW_TOKEN_COOKIE_NAME);
  return response;
}

export async function POST(request: NextRequest) {
  let redirectTo = "/";
  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (
      contentType.includes("application/x-www-form-urlencoded") ||
      contentType.includes("multipart/form-data")
    ) {
      const formData = await request.formData();
      redirectTo = sanitizeRedirectPath(formData.get("redirectTo"), request.url);
    } else if (contentType.includes("application/json")) {
      const body = (await request.json()) as { redirectTo?: unknown };
      redirectTo = sanitizeRedirectPath(
        typeof body?.redirectTo === "string" ? body.redirectTo : null,
        request.url,
      );
    }
  } catch {
    redirectTo = "/";
  }

  return disableDraftAndRedirect(request, redirectTo, 303);
}

export async function GET(request: NextRequest) {
  const redirectTo = sanitizeRedirectPath(
    request.nextUrl.searchParams.get("redirectTo"),
    request.url,
  );
  return disableDraftAndRedirect(request, redirectTo, 307);
}
