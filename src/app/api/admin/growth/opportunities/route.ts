import { NextResponse } from "next/server";
import { assertGrowthAccessAPI, GrowthAuthError } from "@/lib/auth/growth";
import { createScoutStore } from "@/lib/store";
import {
  createOpportunity,
  listOpportunities,
  sanitizeOpportunity,
  setOpportunityStatus,
  setOpportunitySteps,
  type OpportunityStatus,
} from "@/lib/growth/opportunities";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

function fail(error: unknown): NextResponse {
  if (error instanceof GrowthAuthError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
}

export async function GET(request: Request) {
  try {
    await assertGrowthAccessAPI();
  } catch (error) {
    return fail(error);
  }
  const url = new URL(request.url);
  const productKey = url.searchParams.get("product") ?? undefined;
  const status = url.searchParams.get("status") as OpportunityStatus | null;
  const store = await createScoutStore();
  const opportunities = await listOpportunities(store.getSupabaseClient(), productKey, status ?? undefined);
  return NextResponse.json({ opportunities });
}

export async function POST(request: Request) {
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

  const productKey = typeof body.product === "string" && body.product ? body.product : "relay";
  const input = sanitizeOpportunity(body);
  if (!input) return NextResponse.json({ error: "A valid opportunity is required." }, { status: 400 });

  const store = await createScoutStore();
  const id = await createOpportunity(store.getSupabaseClient(), auth.repId, productKey, input);
  if (!id) return NextResponse.json({ error: "Save failed." }, { status: 500 });
  return NextResponse.json({ ok: true, id });
}

export async function PATCH(request: Request) {
  try {
    await assertGrowthAccessAPI();
  } catch (error) {
    return fail(error);
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const id = typeof body.id === "string" ? body.id : "";
  if (!id) return NextResponse.json({ error: "id is required." }, { status: 400 });

  const store = await createScoutStore();
  if (typeof body.status === "string") {
    const ok = await setOpportunityStatus(store.getSupabaseClient(), id, body.status as OpportunityStatus);
    if (!ok) return NextResponse.json({ error: "Status update failed." }, { status: 500 });
  }
  if (Array.isArray(body.execution_steps)) {
    const steps = body.execution_steps.filter((step): step is string => typeof step === "string");
    const ok = await setOpportunitySteps(store.getSupabaseClient(), id, steps);
    if (!ok) return NextResponse.json({ error: "Steps update failed." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
