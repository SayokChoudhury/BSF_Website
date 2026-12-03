import { draftMode } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { PREVIEW_TOKEN_COOKIE_NAME } from "@/lib/preview";

function sanitizeRedirectPath(rawPath: FormDataEntryValue | string | null): string {
  if (typeof rawPath !== "string") {
    return "/";
  }
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return "/";
  }
  return trimmed;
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
      redirectTo = sanitizeRedirectPath(formData.get("redirectTo"));
    } else if (contentType.includes("application/json")) {
      const body = (await request.json()) as { redirectTo?: unknown };
      redirectTo = sanitizeRedirectPath(
        typeof body?.redirectTo === "string" ? body.redirectTo : null,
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
  );
  return disableDraftAndRedirect(request, redirectTo, 307);
}
