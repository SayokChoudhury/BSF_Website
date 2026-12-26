import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getServerEnv } from "@/lib/env";
import { constantTimeEqual } from "@/lib/preview";

const revalidatePayloadSchema = z.object({
  tags: z
    .array(z.string().trim().min(1).max(120))
    .min(1, "At least one cache tag is required.")
    .max(50),
});

export async function POST(request: NextRequest) {
  let expectedSecret: string;
  try {
    expectedSecret = getServerEnv().REVALIDATE_SECRET;
  } catch {
    return NextResponse.json(
      { revalidated: false, message: "Server revalidation is not configured." },
      { status: 500 },
    );
  }

  const providedSecret = request.headers.get("x-revalidate-secret") ?? "";
  if (!constantTimeEqual(providedSecret, expectedSecret)) {
    return NextResponse.json(
      { revalidated: false, message: "Invalid revalidation secret." },
      { status: 401 },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { revalidated: false, message: "Invalid JSON request body." },
      { status: 400 },
    );
  }

  const parsed = revalidatePayloadSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        revalidated: false,
        message: "Body must contain a non-empty `tags` string array.",
      },
      { status: 400 },
    );
  }

  const uniqueTags = Array.from(new Set(parsed.data.tags));
  for (const tag of uniqueTags) {
    revalidateTag(tag, { expire: 0 });
  }
  if (uniqueTags.includes("settings")) {
    revalidatePath("/", "layout");
  }

  return NextResponse.json({
    revalidated: true,
    tags: uniqueTags,
  });
}
