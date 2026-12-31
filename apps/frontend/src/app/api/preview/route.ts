import { draftMode } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import {
  fetchDraftAnnouncementPreview,
  fetchDraftBlogArticlePreview,
  fetchDraftPagePreview,
  fetchDraftServicePreview,
} from "@/lib/api-client";
import { getCanonicalSiteOrigin, getServerEnv } from "@/lib/env";
import {
  PREVIEW_TOKEN_COOKIE_NAME,
  resolvePreviewTargetPath,
  verifySignedPreviewToken,
} from "@/lib/preview";

export async function GET(request: NextRequest) {
  let previewSecret: string;
  let siteOrigin: string;
  try {
    const env = getServerEnv();
    previewSecret = env.PREVIEW_SECRET;
    siteOrigin = getCanonicalSiteOrigin();
  } catch {
    return NextResponse.json(
      { error: "Preview secret or canonical site URL is not configured correctly." },
      { status: 500 },
    );
  }

  const { searchParams } = request.nextUrl;
  const token = searchParams.get("token");
  const entityTypeParam = searchParams.get("entityType");
  const slugParam = searchParams.get("slug");

  const verified = verifySignedPreviewToken(token, previewSecret, {
    entityType: entityTypeParam,
    slug: slugParam,
  });

  if (!verified || !token) {
    return NextResponse.json(
      { error: "Invalid or expired draft preview link." },
      { status: 401 },
    );
  }

  const backendCheck =
    verified.entityType === "page"
      ? await fetchDraftPagePreview(verified.slug, token)
      : verified.entityType === "service"
        ? await fetchDraftServicePreview(verified.slug, token)
        : verified.entityType === "blog"
          ? await fetchDraftBlogArticlePreview(verified.slug, token)
          : await fetchDraftAnnouncementPreview(verified.slug, token);

  if (!backendCheck.ok && !backendCheck.isOffline) {
    return NextResponse.json(
      { error: backendCheck.message },
      { status: backendCheck.status || 401 },
    );
  }

  const draft = await draftMode();
  draft.enable();

  const targetPath = resolvePreviewTargetPath(
    verified.entityType,
    verified.slug,
  );
  const redirectUrl = new URL(targetPath, siteOrigin);
  const response = NextResponse.redirect(redirectUrl, { status: 307 });

  const remainingSeconds = Math.max(
    1,
    Math.floor((verified.exp - Date.now()) / 1000),
  );
  response.cookies.set(PREVIEW_TOKEN_COOKIE_NAME, token.trim(), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: remainingSeconds,
    secure: process.env.NODE_ENV === "production",
  });

  return response;
}
