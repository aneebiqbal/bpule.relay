import { NextResponse } from "next/server";
import { assertGrowthAccessAPI, GrowthAuthError } from "@/lib/auth/growth";
import { createScoutStore } from "@/lib/store";
import { getGrowthProduct, listGrowthProducts } from "@/lib/growth/products";
import { researchProduct } from "@/lib/growth/research";
import { createOpportunity } from "@/lib/growth/opportunities";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 180;

function fail(error: unknown): NextResponse {
  if (error instanceof GrowthAuthError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
}

/**
 * Run evidence-backed research for one product (or every active product when
 * `product=all`). Results are stored as `new` opportunities for human approval.
 */
export async function POST(request: Request) {
  let auth: { repId: string; orgId: string };
  try {
    auth = await assertGrowthAccessAPI();
  } catch (error) {
    return fail(error);
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  } catch {
    body = {};
  }

  const requested = typeof body.product === "string" && body.product ? body.product : "all";
  const store = await createScoutStore();
  const all = await listGrowthProducts(store.getSupabaseClient());
  const targets =
    requested === "all" ? all.filter((product) => product.status === "active") : all.filter((product) => product.product_key === requested);

  if (targets.length === 0) {
    const fallback = requested === "all" ? null : await getGrowthProduct(store.getSupabaseClient(), requested);
    if (!fallback) return NextResponse.json({ error: "Unknown product." }, { status: 404 });
    targets.push(fallback);
  }

  const results = [];
  for (const product of targets) {
    const research = await researchProduct({
      product,
      repId: auth.repId,
      organizationId: auth.orgId,
      skipCache: body.skipCache === true,
    });

    let saved = 0;
    for (const opportunity of research.opportunities) {
      const id = await createOpportunity(store.getSupabaseClient(), auth.repId, product.product_key, opportunity);
      if (id) saved += 1;
    }

    results.push({
      product: product.product_key,
      sources: research.sources,
      partial: research.partial,
      found: research.opportunities.length,
      saved,
    });
  }

  return NextResponse.json({ ok: true, results });
}
