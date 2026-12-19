import { NextResponse } from "next/server";
import { requireCronSecret, createServiceSupabase } from "@/lib/supabase/service";
import { addDays, buildDailySnapshot, buildWeeklySnapshot } from "@/lib/growth/snapshot";
import { listGrowthProducts } from "@/lib/growth/products";
import { buildDailyQueue, buildDailyReport } from "@/lib/growth/queue";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 180;

/**
 * Nightly growth job.
 *
 * For every product: writes the previous day's daily aggregate and the
 * week-ending aggregate, assembles the next daily work queue, and writes the
 * daily report. Idempotent: re-running the same date overwrites the same rows.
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
  const products = await listGrowthProducts(client);
  const keys = products.length > 0 ? products.map((product) => product.product_key) : ["relay"];

  const results = [];
  for (const productKey of keys) {
    const [daily, weekly, queue, report] = await Promise.all([
      buildDailySnapshot(client, date, productKey),
      buildWeeklySnapshot(client, date, productKey),
      buildDailyQueue(client, null, productKey, date),
      buildDailyReport(client, productKey, date),
    ]);
    results.push({
      product: productKey,
      daily: daily
        ? { visitors: daily.metrics.visitors, signups: daily.metrics.signups, pageviews: daily.metrics.pageviews }
        : null,
      weekly: weekly
        ? { visitors: weekly.metrics.visitors, signups: weekly.metrics.signups, pageviews: weekly.metrics.pageviews }
        : null,
      queue: queue.length,
      report: report
        ? {
            visitors: report.metrics.visitors,
            signups: report.metrics.signups,
            approvals: report.opportunities.new + report.opportunities.approved,
          }
        : null,
    });
  }

  return NextResponse.json({ ok: true, date, results });
}
