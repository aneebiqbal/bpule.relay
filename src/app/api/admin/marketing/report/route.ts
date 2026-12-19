import { NextResponse } from "next/server";
import { assertGrowthAccessAPI, GrowthAuthError } from "@/lib/auth/growth";
import { createScoutStore } from "@/lib/store";
import { listGrowthEventRows } from "@/lib/growth/server";
import { growthReportMarkdown, summarizeGrowth } from "@/lib/growth/metrics";
import { listMarketingRows } from "@/lib/growth/marketing";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

function dateString(daysAgo: number): string {
  return new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Portfolio-safe growth report: the measured funnel plus the marketing
 * experiments and AI-visibility observations recorded against it. Every number
 * comes from stored data; nothing is projected or fabricated.
 */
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
  const rangeDays = Number(url.searchParams.get("range")) === 90 ? 90 : 30;
  const from = url.searchParams.get("from") ?? dateString(rangeDays - 1);
  const to = url.searchParams.get("to") ?? dateString(0);
  const productKey = url.searchParams.get("product") ?? "relay";

  const store = await createScoutStore();
  const client = store.getSupabaseClient();
  const rows = await listGrowthEventRows(client, { from, to, productKey });
  const metrics = summarizeGrowth(rows, { from, to });

  const [experiments, observations, keywords] = await Promise.all([
    listMarketingRows(client, "marketing_experiments", productKey),
    listMarketingRows(client, "marketing_observations", productKey),
    listMarketingRows(client, "marketing_keywords", productKey),
  ]);

  const lines: string[] = [
    growthReportMarkdown(metrics),
    ``,
    `## Marketing experiments recorded`,
    ``,
  ];
  if (experiments.length === 0) {
    lines.push(`- None recorded yet.`);
  }
  for (const row of experiments) {
    lines.push(
      `- ${row.title} — status ${row.status}. Baseline ${row.baseline_value ?? "n/a"}, result ${row.result_value ?? "n/a"}.`,
    );
    if (typeof row.evidence_url === "string" && row.evidence_url) {
      lines.push(`  Evidence: ${row.evidence_url}`);
    }
  }

  lines.push(``, `## AI-search visibility observations`, ``);
  if (observations.length === 0) {
    lines.push(`- None recorded yet. Observations are human-recorded; no AI citation is implied unless cited.`);
  }
  for (const row of observations) {
    lines.push(
      `- [${row.platform}] "${row.query}" on ${row.observed_at}: ${row.cited ? "cited" : "not cited"}${row.citation_url ? ` (${row.citation_url})` : ""}.`,
    );
  }

  lines.push(``, `## Target keywords`, ``);
  if (keywords.length === 0) lines.push(`- None recorded yet.`);
  for (const row of keywords) {
    lines.push(`- ${row.keyword} (${row.status ?? "researching"}) — target ${row.target_page ?? "n/a"}.`);
  }

  lines.push(
    ``,
    `---`,
    `Generated from first-party analytics and human-recorded marketing data. No rankings, downloads, reviews or revenue are implied.`,
  );

  const markdown = lines.join("\n");
  return new NextResponse(markdown, {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="relay-portfolio-${from}-${to}.md"`,
    },
  });
}
