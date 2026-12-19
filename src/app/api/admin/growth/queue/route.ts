import { NextResponse } from "next/server";
import { assertGrowthAccessAPI, GrowthAuthError } from "@/lib/auth/growth";
import { createScoutStore } from "@/lib/store";
import {
  buildDailyQueue,
  listQueue,
  updateQueueItem,
  type QueueStatus,
} from "@/lib/growth/queue";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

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
  const status = url.searchParams.get("status") as QueueStatus | null;
  const store = await createScoutStore();
  const items = await listQueue(store.getSupabaseClient(), productKey, status ?? undefined);
  return NextResponse.json({ items });
}

/** Build today's queue for one product (defaults to the first active product). */
export async function POST(request: Request) {
  let auth: { repId: string; orgId: string };
  try {
    auth = await assertGrowthAccessAPI();
  } catch (error) {
    return fail(error);
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  } catch {
    body = {};
  }
  const productKey = typeof body.product === "string" && body.product ? body.product : "relay";

  const store = await createScoutStore();
  const items = await buildDailyQueue(store.getSupabaseClient(), auth.repId, productKey);
  return NextResponse.json({ ok: true, items });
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
  const status = body.status as QueueStatus;
  if (!id || !["todo", "in_progress", "done", "blocked"].includes(status)) {
    return NextResponse.json({ error: "id and a valid status are required." }, { status: 400 });
  }

  const store = await createScoutStore();
  const ok = await updateQueueItem(store.getSupabaseClient(), id, {
    status,
    evidence: typeof body.evidence === "string" ? body.evidence : undefined,
  });
  if (!ok) {
    return NextResponse.json(
      { error: status === "done" ? "Done requires completion evidence." : "Update failed." },
      { status: 400 },
    );
  }
  return NextResponse.json({ ok: true });
}
