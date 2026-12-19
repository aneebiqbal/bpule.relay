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

export async function GET(request: Request) {
  try {
    await assertGrowthAccessAPI();
  } catch (error) {
    return fail(error);
  }
  const productKey = new URL(request.url).searchParams.get("product") ?? "relay";
  const store = await createScoutStore();
  const rows = await listAllMarketingRows(store.getSupabaseClient(), productKey);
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
  const productKey = typeof body.product === "string" && body.product ? body.product : "relay";

  const store = await createScoutStore();
  const client = store.getSupabaseClient();
  const ok = await upsertMarketingRow(client, table, auth.repId, id, body, productKey);
  if (!ok) {
    return NextResponse.json({ error: "Save failed." }, { status: 500 });
  }

  // Approval gate: record who approved a draft experiment and when.
  if (body.approve === true && table === "marketing_experiments" && id) {
    const { error } = await client
      .from(table)
      .update({ status: "planned", approved_at: new Date().toISOString(), approved_by: auth.repId })
      .eq("id", id)
      .eq("organization_id", auth.orgId);
    if (error) {
      console.error("[marketing] approval update failed:", error.message);
    }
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
  const productKey = typeof body.product === "string" && body.product ? body.product : "relay";
  if (!MARKETING_TABLES.includes(table) || !id) {
    return NextResponse.json({ error: "Unknown row." }, { status: 400 });
  }

  const store = await createScoutStore();
  const ok = await deleteMarketingRow(store.getSupabaseClient(), table, id, productKey);
  if (!ok) {
    return NextResponse.json({ error: "Delete failed." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
