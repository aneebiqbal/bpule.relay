import { NextResponse } from "next/server";
import { assertGrowthAccessAPI, GrowthAuthError } from "@/lib/auth/growth";
import { createScoutStore } from "@/lib/store";
import { listGrowthEventRows } from "@/lib/growth/server";
import { getBaselineSnapshot } from "@/lib/growth/snapshot";
import {
  compareMetrics,
  growthMetricsToCsv,
  growthReportMarkdown,
  summarizeGrowth,
  type GrowthMetrics,
} from "@/lib/growth/metrics";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

function dateString(daysAgo: number): string {
  return new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
}

function parseRange(raw: string | null): 7 | 30 | 90 {
  const n = Number(raw);
  return n === 7 || n === 90 ? n : 30;
}

export async function GET(request: Request) {
  try {
    await assertGrowthAccessAPI();
  } catch (error) {
    if (error instanceof GrowthAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const url = new URL(request.url);
  const rangeDays = parseRange(url.searchParams.get("range"));
  const format = url.searchParams.get("format") ?? "json";
  const compare = url.searchParams.get("compare") ?? "previous";

  const from = url.searchParams.get("from") ?? dateString(rangeDays - 1);
  const to = url.searchParams.get("to") ?? dateString(0);
  const productKey = url.searchParams.get("product") ?? "relay";

  const store = await createScoutStore();
  const client = store.getSupabaseClient();

  const baseline = compare === "baseline" ? await getBaselineSnapshot(client, from, productKey) : null;

  const [currentRows, previousRows] = await Promise.all([
    listGrowthEventRows(client, { from, to, productKey }),
    compare === "previous"
      ? listGrowthEventRows(client, {
          from: dateString(rangeDays * 2 - 1),
          to: dateString(rangeDays),
          productKey,
        })
      : Promise.resolve([]),
  ]);

  const current: GrowthMetrics = summarizeGrowth(currentRows, { from, to });
  const comparison =
    compare === "previous"
      ? compareMetrics(current, summarizeGrowth(previousRows, {
          from: dateString(rangeDays * 2 - 1),
          to: dateString(rangeDays),
        }))
      : compare === "baseline"
        ? compareMetrics(
            current,
            baseline?.metrics ?? summarizeGrowth([], { from, to }),
          )
        : undefined;

  if (format === "csv") {
    const csv = growthMetricsToCsv(current);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="relay-growth-${from}-${to}.csv"`,
      },
    });
  }

  if (format === "markdown") {
    const markdown = growthReportMarkdown(current, comparison);
    return new NextResponse(markdown, {
      status: 200,
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="relay-growth-${from}-${to}.md"`,
      },
    });
  }

  return NextResponse.json({ metrics: current, comparison, range: { from, to, rangeDays, compare } });
}
