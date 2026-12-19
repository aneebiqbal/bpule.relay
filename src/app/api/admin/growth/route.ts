import { NextResponse } from "next/server";
import { assertGrowthAccessAPI, GrowthAuthError } from "@/lib/auth/growth";
import { createScoutStore } from "@/lib/store";
import {
  listGrowthProducts,
  upsertGrowthProduct,
  type GrowthProductInput,
} from "@/lib/growth/products";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

function fail(error: unknown): NextResponse {
  if (error instanceof GrowthAuthError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
}

export async function GET() {
  try {
    await assertGrowthAccessAPI();
  } catch (error) {
    return fail(error);
  }
  const store = await createScoutStore();
  const products = await listGrowthProducts(store.getSupabaseClient());
  return NextResponse.json({ products });
}

export async function PUT(request: Request) {
  let auth: { repId: string; orgId: string };
  try {
    auth = await assertGrowthAccessAPI();
  } catch (error) {
    return fail(error);
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const productKey = typeof body.productKey === "string" ? body.productKey : "";
  if (!productKey) return NextResponse.json({ error: "productKey is required." }, { status: 400 });

  const input: GrowthProductInput = {
    name: body.name as string | undefined,
    tagline: body.tagline as string | undefined,
    website: body.website as string | undefined,
    positioning: body.positioning as string | undefined,
    audience: body.audience as string | undefined,
    competitors: Array.isArray(body.competitors) ? (body.competitors as string[]) : undefined,
    goals: Array.isArray(body.goals) ? (body.goals as string[]) : undefined,
    channels: Array.isArray(body.channels) ? (body.channels as string[]) : undefined,
    status: body.status as GrowthProductInput["status"],
    sort_order: typeof body.sort_order === "number" ? body.sort_order : undefined,
  };

  const store = await createScoutStore();
  const ok = await upsertGrowthProduct(store.getSupabaseClient(), productKey, input);
  if (!ok) return NextResponse.json({ error: "Save failed." }, { status: 500 });
  return NextResponse.json({ ok: true, repId: auth.repId });
}
