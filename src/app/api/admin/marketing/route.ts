import { NextResponse } from "next/server";
import { assertGrowthAccessAPI, GrowthAuthError } from "@/lib/auth/growth";
import { createScoutStore } from "@/lib/store";
import {
  deleteMarketingRow,
  listAllMarketingRows,
  MARKETING_TABLES,
  upsertMarketingRow,
  type MarketingTable,
} from "@/lib/growth/marketing";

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
  const rows = await listAllMarketingRows(store.getSupabaseClient());
  return NextResponse.json({ rows });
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

  const table = body.table as MarketingTable;
  if (!MARKETING_TABLES.includes(table)) {
    return NextResponse.json({ error: "Unknown table." }, { status: 400 });
  }
  const id = typeof body.id === "string" && body.id ? body.id : null;

  const store = await createScoutStore();
  const ok = await upsertMarketingRow(store.getSupabaseClient(), table, auth.repId, id, body);
  if (!ok) {
    return NextResponse.json({ error: "Save failed." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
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

  const table = body.table as MarketingTable;
  const id = typeof body.id === "string" ? body.id : "";
  if (!MARKETING_TABLES.includes(table) || !id) {
    return NextResponse.json({ error: "Unknown row." }, { status: 400 });
  }

  const store = await createScoutStore();
  const ok = await deleteMarketingRow(store.getSupabaseClient(), table, id);
  if (!ok) {
    return NextResponse.json({ error: "Delete failed." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
