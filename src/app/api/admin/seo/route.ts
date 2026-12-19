import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { assertGrowthAccessAPI, GrowthAuthError } from "@/lib/auth/growth";
import { createScoutStore } from "@/lib/store";
import { listSeoMetadata, upsertSeoMetadata, type SeoMetadataRow } from "@/lib/growth/server";
import { clearSeoOverrideCache } from "@/lib/seo/overrides";
import { PUBLIC_PAGES } from "@/lib/seo/public-pages";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await assertGrowthAccessAPI();
  } catch (error) {
    if (error instanceof GrowthAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const productKey = new URL(request.url).searchParams.get("product") ?? "relay";
  const store = await createScoutStore();
  const rows = await listSeoMetadata(store.getSupabaseClient(), productKey);
  const byPath: Record<string, SeoMetadataRow> = {};
  for (const row of rows) {
    byPath[row.page_path] = row;
  }

  return NextResponse.json({
    pages: PUBLIC_PAGES.map((page) => ({ ...page, overrides: byPath[page.path] ?? null })),
  });
}

interface PutBody {
  pagePath?: string;
  product?: string;
  title?: string;
  description?: string;
  canonicalPath?: string;
  ogTitle?: string;
  ogDescription?: string;
  ogImage?: string;
  robotsIndex?: boolean;
}

export async function PUT(request: Request) {
  let auth: Awaited<ReturnType<typeof assertGrowthAccessAPI>>;
  try {
    auth = await assertGrowthAccessAPI();
  } catch (error) {
    if (error instanceof GrowthAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let body: PutBody;
  try {
    body = (await request.json()) as PutBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const pagePath = typeof body.pagePath === "string" ? body.pagePath : "";
  if (!PUBLIC_PAGES.some((page) => page.path === pagePath)) {
    return NextResponse.json({ error: "Unknown page." }, { status: 400 });
  }
  const productKey = typeof body.product === "string" && body.product ? body.product : "relay";

  // Empty text means "clear the override", so a field can be returned to the
  // built-in default without a separate delete action.
  const text = (value: unknown, max: number): string | undefined => {
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    return trimmed ? trimmed.slice(0, max) : undefined;
  };

  const store = await createScoutStore();
  const ok = await upsertSeoMetadata(store.getSupabaseClient(), auth.repId, {
    pagePath,
    title: text(body.title, 120),
    description: text(body.description, 300),
    canonicalPath: text(body.canonicalPath, 300),
    ogTitle: text(body.ogTitle, 120),
    ogDescription: text(body.ogDescription, 300),
    ogImage: text(body.ogImage, 500),
    robotsIndex: typeof body.robotsIndex === "boolean" ? body.robotsIndex : undefined,
  }, productKey);

  if (!ok) {
    return NextResponse.json({ error: "Save failed." }, { status: 500 });
  }

  clearSeoOverrideCache();
  revalidatePath(pagePath, "page");
  return NextResponse.json({ ok: true });
}
