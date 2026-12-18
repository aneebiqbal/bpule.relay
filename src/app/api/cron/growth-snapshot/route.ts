import { NextResponse } from "next/server";
import { requireCronSecret, createServiceSupabase } from "@/lib/supabase/service";
import { addDays, buildDailySnapshot, buildWeeklySnapshot } from "@/lib/growth/snapshot";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Nightly growth snapshot.
 *
 * Writes the previous day's daily aggregate and the week-ending aggregate, so
 * the dashboard's baseline comparison reads a stored number instead of a
 * recomputation. Idempotent: re-running the same date overwrites the same row.
 *
 *   GET /api/cron/growth-snapshot            (yesterday)
 *   GET /api/cron/growth-snapshot?date=YYYY-MM-DD
 */
export async function GET(request: Request) {
  const auth = requireCronSecret(request);
  if (!auth.ok) {
    return NextResponse.json({ error: "Unauthorized." }, { status: auth.status });
  }

  const date = new URL(request.url).searchParams.get("date")
    ?? addDays(new Date().toISOString().slice(0, 10), -1);

  const client = createServiceSupabase();
  const [daily, weekly] = await Promise.all([
    buildDailySnapshot(client, date),
    buildWeeklySnapshot(client, date),
  ]);

  return NextResponse.json({
    ok: true,
    date,
    daily: daily
      ? { visitors: daily.metrics.visitors, signups: daily.metrics.signups, pageviews: daily.metrics.pageviews }
      : null,
    weekly: weekly
      ? { visitors: weekly.metrics.visitors, signups: weekly.metrics.signups, pageviews: weekly.metrics.pageviews }
      : null,
  });
}
