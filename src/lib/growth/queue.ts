/**
 * The daily growth work queue and the automatic daily report.
 *
 * The queue is assembled from real records — approved opportunities, planned
 * experiments, calendar items due this week and data-quality issues — never
 * from a template. Each item carries the evidence that completed it, so "done"
 * is provable rather than asserted.
 *
 * The daily report is written by the nightly cron and by the Growth home on
 * demand. It states what changed, what is waiting on a human, and what the data
 * cannot say yet.
 */
import type { DbClient } from "@/lib/db/types";
import { GROWTH_ORGANIZATION_ID } from "./org";
import { listGrowthEventRows, getGrowthFreshness } from "./server";
import { summarizeGrowth } from "./metrics";
import { listOpportunities, type OpportunityStatus } from "./opportunities";
import { listMarketingRows } from "./marketing";
import { buildRetentionReport } from "./retention";

export type QueueKind = "opportunity" | "experiment" | "calendar" | "issue" | "review";
export type QueueStatus = "todo" | "in_progress" | "done" | "blocked";

export interface QueueItem {
  id: string;
  product_key: string;
  opportunity_id: string | null;
  title: string;
  detail: string | null;
  kind: QueueKind;
  status: QueueStatus;
  due_date: string | null;
  evidence: string | null;
  source: string | null;
}

export interface DailyReportSummary {
  date: string;
  metrics: {
    visitors: number;
    signups: number;
    activations: number;
    pageviews: number;
    revenueEvents: number;
    conversionRate: number | null;
  };
  previous: {
    visitors: number;
    signups: number;
    activations: number;
  };
  opportunities: Record<OpportunityStatus, number>;
  experiments: Record<string, number>;
  queue: { total: number; done: number; blocked: number };
  retention: Array<{ cohort: string; rate: number | null; matured: boolean }>;
  notes: string[];
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDays(date: string, days: number): string {
  const time = Date.parse(`${date}T00:00:00Z`);
  return new Date(time + days * 86_400_000).toISOString().slice(0, 10);
}

function row(input: Record<string, unknown>): QueueItem {
  return {
    id: String(input.id),
    product_key: String(input.product_key),
    opportunity_id: (input.opportunity_id as string) ?? null,
    title: String(input.title),
    detail: (input.detail as string) ?? null,
    kind: (input.kind as QueueKind) ?? "task",
    status: (input.status as QueueStatus) ?? "todo",
    due_date: (input.due_date as string) ?? null,
    evidence: (input.evidence as string) ?? null,
    source: (input.source as string) ?? null,
  };
}

const COLUMNS =
  "id, product_key, opportunity_id, title, detail, kind, status, due_date, evidence, source";

export async function listQueue(
  client: DbClient,
  productKey?: string,
  status?: QueueStatus,
): Promise<QueueItem[]> {
  const builder = client
    .from("growth_queue_items")
    .select(COLUMNS)
    .eq("organization_id", GROWTH_ORGANIZATION_ID)
    .order("due_date", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(200);
  if (productKey) builder.eq("product_key", productKey);
  if (status) builder.eq("status", status);
  const { data, error } = await builder;
  if (error) {
    console.error("[growth] queue read failed:", error.message);
    return [];
  }
  return ((data ?? []) as Record<string, unknown>[]).map(row);
}

/**
 * Assemble and persist today's queue for one product. Existing items are kept
 * (including completed ones); only missing sources are added, so a human's
 * progress is never wiped by the cron.
 */
export async function buildDailyQueue(
  client: DbClient,
  repId: string | null,
  productKey: string,
  date = today(),
): Promise<QueueItem[]> {
  const existing = await listQueue(client, productKey);
  const existingSources = new Set(existing.map((item) => item.source).filter(Boolean));

  const inserts: Array<Record<string, unknown>> = [];

  const opportunities = await listOpportunities(client, productKey);
  for (const opportunity of opportunities) {
    if (opportunity.status !== "approved" && opportunity.status !== "new") continue;
    const source = `opportunity:${opportunity.id}`;
    if (existingSources.has(source)) continue;
    inserts.push({
      title: opportunity.title,
      detail: opportunity.summary ?? opportunity.expected_impact ?? null,
      kind: "opportunity",
      opportunity_id: opportunity.id,
      status: "todo",
      due_date: date,
      source,
    });
  }

  const experiments = await listMarketingRows(client, "marketing_experiments", productKey);
  for (const experiment of experiments) {
    const status = String(experiment.status ?? "");
    if (status !== "planned" && status !== "awaiting_approval") continue;
    const id = String(experiment.id);
    const source = `experiment:${id}`;
    if (existingSources.has(source)) continue;
    inserts.push({
      title: String(experiment.title ?? "Experiment"),
      detail:
        status === "awaiting_approval"
          ? "Review the AI-assisted preparation and approve before it runs."
          : String(experiment.hypothesis ?? experiment.change_summary ?? ""),
      kind: "experiment",
      status: "todo",
      due_date: (experiment.end_date as string) ?? date,
      source,
    });
  }

  const calendar = await listMarketingRows(client, "marketing_calendar", productKey);
  for (const item of calendar) {
    const status = String(item.status ?? "");
    if (status !== "scheduled" && status !== "drafting") continue;
    const publish = typeof item.publish_date === "string" ? item.publish_date : null;
    if (publish && publish > addDays(date, 7)) continue;
    const id = String(item.id);
    const source = `calendar:${id}`;
    if (existingSources.has(source)) continue;
    inserts.push({
      title: String(item.title ?? "Content"),
      detail: `Publish on ${publish ?? "the planned date"} via ${String(item.channel ?? "the planned channel")}.`,
      kind: "calendar",
      status: "todo",
      due_date: publish ?? date,
      source,
    });
  }

  const freshness = await getGrowthFreshness(client, productKey);
  if (!freshness.lastReceivedAt) {
    const source = "issue:no-recent-events";
    if (!existingSources.has(source)) {
      inserts.push({
        title: "Confirm this product is sending growth events",
        detail:
          "No included growth events have been received. A zero here means the collector is not wired up, not that there is no traffic.",
        kind: "issue",
        status: "todo",
        due_date: date,
        source,
      });
    }
  }

  for (const item of inserts.slice(0, 20)) {
    const { error } = await client.from("growth_queue_items").insert({
      organization_id: GROWTH_ORGANIZATION_ID,
      product_key: productKey,
      created_by: repId,
      ...item,
    });
    if (error) console.error("[growth] queue insert failed:", error.message);
  }

  return listQueue(client, productKey);
}

/** Complete or block an item. Done requires evidence. */
export async function updateQueueItem(
  client: DbClient,
  id: string,
  patch: { status: QueueStatus; evidence?: string },
): Promise<boolean> {
  if (patch.status === "done" && !patch.evidence?.trim()) return false;
  const { error } = await client
    .from("growth_queue_items")
    .update({
      status: patch.status,
      evidence: patch.evidence?.trim() ? patch.evidence.trim() : null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("organization_id", GROWTH_ORGANIZATION_ID);
  if (error) {
    console.error("[growth] queue update failed:", error.message);
    return false;
  }
  return true;
}

/** Build and store one product's daily report. Idempotent per day. */
export async function buildDailyReport(
  client: DbClient,
  productKey: string,
  date = today(),
): Promise<DailyReportSummary | null> {
  const [currentRows, previousRows, freshness, opportunities, queue, retention] = await Promise.all([
    listGrowthEventRows(client, { from: date, to: date, productKey }),
    listGrowthEventRows(client, { from: addDays(date, -1), to: addDays(date, -1), productKey }),
    getGrowthFreshness(client, productKey),
    listOpportunities(client, productKey),
    listQueue(client, productKey),
    buildRetentionReport(client, productKey, { weeks: 6, now: new Date() }),
  ]);

  const current = summarizeGrowth(currentRows, { from: date, to: date });
  const previous = summarizeGrowth(previousRows, { from: addDays(date, -1), to: addDays(date, -1) });

  const opportunityCounts: Record<OpportunityStatus, number> = {
    new: 0,
    approved: 0,
    active: 0,
    done: 0,
    dismissed: 0,
  };
  for (const opportunity of opportunities) opportunityCounts[opportunity.status] += 1;

  const experiments = await listMarketingRows(client, "marketing_experiments", productKey);
  const experimentCounts: Record<string, number> = {};
  for (const experiment of experiments) {
    const status = String(experiment.status ?? "planned");
    experimentCounts[status] = (experimentCounts[status] ?? 0) + 1;
  }

  const notes: string[] = [];
  if (!freshness.lastReceivedAt) {
    notes.push("No included growth events yet. Confirm the collector is wired before reading any zero.");
  }
  if (opportunityCounts.new > 0) {
    notes.push(`${opportunityCounts.new} researched opportunity/opportunities await human approval.`);
  }
  if (opportunityCounts.approved > 0) {
    notes.push(`${opportunityCounts.approved} approved opportunity/opportunities are ready to execute.`);
  }
  const blocked = queue.filter((item) => item.status === "blocked").length;
  if (blocked > 0) notes.push(`${blocked} queue item(s) are blocked and need a decision.`);

  const summary: DailyReportSummary = {
    date,
    metrics: {
      visitors: current.visitors,
      signups: current.signups,
      activations: current.activations,
      pageviews: current.pageviews,
      revenueEvents: current.revenueEvents,
      conversionRate: current.conversionRate,
    },
    previous: {
      visitors: previous.visitors,
      signups: previous.signups,
      activations: previous.activations,
    },
    opportunities: opportunityCounts,
    experiments: experimentCounts,
    queue: {
      total: queue.length,
      done: queue.filter((item) => item.status === "done").length,
      blocked,
    },
    retention: retention.slice(-4).map((cohort) => ({
      cohort: cohort.cohort,
      rate: cohort.rate,
      matured: cohort.matured,
    })),
    notes,
  };

  const { error } = await client.from("growth_daily_reports").upsert(
    {
      organization_id: GROWTH_ORGANIZATION_ID,
      product_key: productKey,
      report_date: date,
      summary,
    },
    { onConflict: "organization_id,product_key,report_date" },
  );
  if (error) {
    console.error("[growth] daily report write failed:", error.message);
    return null;
  }
  return summary;
}

export async function getDailyReport(
  client: DbClient,
  productKey: string,
  date = today(),
): Promise<DailyReportSummary | null> {
  const { data, error } = await client
    .from("growth_daily_reports")
    .select("summary")
    .eq("organization_id", GROWTH_ORGANIZATION_ID)
    .eq("product_key", productKey)
    .eq("report_date", date)
    .maybeSingle();
  if (error) {
    console.error("[growth] daily report read failed:", error.message);
    return null;
  }
  return (data?.summary as DailyReportSummary) ?? null;
}
