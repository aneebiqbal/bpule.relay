import { NextResponse } from "next/server";
import { assertGrowthAccessAPI, GrowthAuthError } from "@/lib/auth/growth";
import { createScoutStore } from "@/lib/store";
import { buildDailyReport, getDailyReport } from "@/lib/growth/queue";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

function fail(error: unknown): NextResponse {
  if (error instanceof GrowthAuthError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
}

/** Today's automatic report for one product. Builds it if the cron has not yet. */
export async function GET(request: Request) {
  try {
    await assertGrowthAccessAPI();
  } catch (error) {
    return fail(error);
  }

  const url = new URL(request.url);
  const productKey = url.searchParams.get("product") ?? "relay";
  const date = url.searchParams.get("date") ?? new Date().toISOString().slice(0, 10);

  const store = await createScoutStore();
  const client = store.getSupabaseClient();
  const existing = await getDailyReport(client, productKey, date);
  if (existing) return NextResponse.json({ report: existing, fromCache: true });

  const report = await buildDailyReport(client, productKey, date);
  if (!report) return NextResponse.json({ error: "Report failed." }, { status: 500 });
  return NextResponse.json({ report });
}
