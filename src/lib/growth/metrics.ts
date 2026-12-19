/**
 * Growth metric aggregation. Pure functions over already-filtered event rows,
 * so the dashboard, the CSV export and the weekly report all compute the exact
 * same numbers.
 */
import {
  ACTIVATION_EVENTS,
  CONVERSION_EVENTS,
  REVENUE_EVENTS,
  GrowthEvents,
  type GrowthEventName,
} from "./events";
import { sourceLabel, type UtmValues } from "./filter";

export interface GrowthEventRow {
  event_name: string;
  occurred_at: string;
  visitor_hash: string;
  session_hash: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  referrer_host: string | null;
  page_path: string | null;
  landing_path: string | null;
  device_class: string | null;
  metadata: Record<string, unknown>;
  /** Conversion/revenue events are counted only when verified. Absent = legacy row. */
  verified?: boolean;
}

export interface GrowthFunnel {
  visitors: number;
  signups: number;
  activations: number;
  revenue: number;
  visitorToSignup: number | null;
  signupToActivation: number | null;
  activationToRevenue: number | null;
}

export interface GrowthMetrics {
  from: string;
  to: string;
  visitors: number;
  sessions: number;
  pageviews: number;
  signups: number;
  activations: number;
  revenueEvents: number;
  /** Conversion/revenue events refused because they were not tied to an account. */
  unverifiedConversions: number;
  conversionRate: number | null;
  activationRate: number | null;
  funnel: GrowthFunnel;
  bySource: SourceMetric[];
  byCampaign: CampaignMetric[];
  byDay: DayMetric[];
  byEvent: EventMetric[];
  retention: RetentionMetric[];
}

export interface SourceMetric {
  source: string;
  visitors: number;
  signups: number;
  activations: number;
}

export interface CampaignMetric {
  campaign: string;
  source: string;
  medium: string;
  visitors: number;
  signups: number;
  activations: number;
}

export interface DayMetric {
  date: string;
  visitors: number;
  sessions: number;
  pageviews: number;
  signups: number;
  activations: number;
}

export interface EventMetric {
  event: string;
  count: number;
}

export interface RetentionMetric {
  cohort: string;
  visitors: number;
  returning: number;
  rate: number | null;
}

export interface MetricRange {
  from: string;
  to: string;
}

function dateKey(iso: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "unknown";
  return new Date(time).toISOString().slice(0, 10);
}

function utmOf(row: GrowthEventRow): UtmValues {
  return {
    utm_source: row.utm_source ?? undefined,
    utm_medium: row.utm_medium ?? undefined,
    utm_campaign: row.utm_campaign ?? undefined,
    utm_content: row.utm_content ?? undefined,
    utm_term: row.utm_term ?? undefined,
  };
}

function rate(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return Number(((numerator / denominator) * 100).toFixed(2));
}

export function summarizeGrowth(
  rows: readonly GrowthEventRow[],
  range: MetricRange,
): GrowthMetrics {
  const fromTime = Date.parse(`${range.from}T00:00:00Z`);
  const toTime = Date.parse(`${range.to}T00:00:00Z`);

  const inRange = rows.filter((row) => {
    const time = Date.parse(row.occurred_at);
    return Number.isFinite(time) && time >= fromTime && time <= toTime + 86_399_999;
  });

  const visitors = new Set<string>();
  const sessions = new Set<string>();
  const bySource = new Map<string, SourceMetric>();
  const byCampaign = new Map<string, CampaignMetric>();
  const byDay = new Map<string, DayMetric>();
  const byEvent = new Map<string, number>();
  const dayVisitors = new Map<string, Set<string>>();
  const daySessions = new Map<string, Set<string>>();
  const sourceVisitors = new Map<string, Set<string>>();
  const campaignVisitors = new Map<string, Set<string>>();

  let pageviews = 0;
  let signups = 0;
  let activations = 0;
  let revenueEvents = 0;
  let unverifiedConversions = 0;

  /** A conversion/revenue event is only real when the ingestion layer tied it to an account. */
  const countsAsConversion = (row: GrowthEventRow) =>
    (CONVERSION_EVENTS as readonly string[]).includes(row.event_name) && row.verified !== false;
  const countsAsRevenue = (row: GrowthEventRow) =>
    (REVENUE_EVENTS as readonly string[]).includes(row.event_name) && row.verified !== false;

  for (const row of inRange) {
    visitors.add(row.visitor_hash);
    if (row.session_hash) sessions.add(row.session_hash);
    byEvent.set(row.event_name, (byEvent.get(row.event_name) ?? 0) + 1);

    if (row.event_name === GrowthEvents.PAGE_VIEW) pageviews += 1;
    if (countsAsConversion(row)) signups += 1;
    else if (
      (CONVERSION_EVENTS as readonly string[]).includes(row.event_name) ||
      (REVENUE_EVENTS as readonly string[]).includes(row.event_name)
    ) {
      unverifiedConversions += 1;
    }
    if ((ACTIVATION_EVENTS as readonly string[]).includes(row.event_name)) activations += 1;
    if (countsAsRevenue(row)) revenueEvents += 1;

    const utm = utmOf(row);
    const label = sourceLabel(utm);
    const source = bySource.get(label) ?? { source: label, visitors: 0, signups: 0, activations: 0 };
    source.signups += countsAsConversion(row) ? 1 : 0;
    source.activations += (ACTIVATION_EVENTS as readonly string[]).includes(row.event_name) ? 1 : 0;
    bySource.set(label, source);
    if (!sourceVisitors.has(label)) sourceVisitors.set(label, new Set());
    sourceVisitors.get(label)!.add(row.visitor_hash);

    if (row.utm_campaign) {
      const campaign = byCampaign.get(row.utm_campaign) ?? {
        campaign: row.utm_campaign,
        source: row.utm_source ?? "(direct)",
        medium: row.utm_medium ?? "(none)",
        visitors: 0,
        signups: 0,
        activations: 0,
      };
      campaign.signups += countsAsConversion(row) ? 1 : 0;
      campaign.activations += (ACTIVATION_EVENTS as readonly string[]).includes(row.event_name) ? 1 : 0;
      byCampaign.set(row.utm_campaign, campaign);
      if (!campaignVisitors.has(row.utm_campaign)) campaignVisitors.set(row.utm_campaign, new Set());
      campaignVisitors.get(row.utm_campaign)!.add(row.visitor_hash);
    }

    const day = dateKey(row.occurred_at);
    const bucket = byDay.get(day) ?? {
      date: day,
      visitors: 0,
      sessions: 0,
      pageviews: 0,
      signups: 0,
      activations: 0,
    };
    if (row.event_name === GrowthEvents.PAGE_VIEW) bucket.pageviews += 1;
    if (countsAsConversion(row)) bucket.signups += 1;
    if ((ACTIVATION_EVENTS as readonly string[]).includes(row.event_name)) bucket.activations += 1;
    byDay.set(day, bucket);
    if (!dayVisitors.has(day)) dayVisitors.set(day, new Set());
    dayVisitors.get(day)!.add(row.visitor_hash);
    if (row.session_hash) {
      if (!daySessions.has(day)) daySessions.set(day, new Set());
      daySessions.get(day)!.add(row.session_hash);
    }
  }

  const dayMetrics = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
  for (const bucket of dayMetrics) {
    bucket.visitors = dayVisitors.get(bucket.date)?.size ?? 0;
    bucket.sessions = daySessions.get(bucket.date)?.size ?? 0;
  }
  for (const metric of bySource.values()) {
    metric.visitors = sourceVisitors.get(metric.source)?.size ?? 0;
  }
  for (const metric of byCampaign.values()) {
    metric.visitors = campaignVisitors.get(metric.campaign)?.size ?? 0;
  }

  return {
    from: range.from,
    to: range.to,
    visitors: visitors.size,
    sessions: sessions.size,
    pageviews,
    signups,
    activations,
    revenueEvents,
    unverifiedConversions,
    conversionRate: rate(signups, visitors.size),
    activationRate: rate(activations, visitors.size),
    funnel: {
      visitors: visitors.size,
      signups,
      activations,
      revenue: revenueEvents,
      visitorToSignup: rate(signups, visitors.size),
      signupToActivation: rate(activations, signups),
      activationToRevenue: rate(revenueEvents, activations),
    },
    bySource: [...bySource.values()].sort((a, b) => b.visitors - a.visitors),
    byCampaign: [...byCampaign.values()].sort((a, b) => b.visitors - a.visitors),
    byDay: dayMetrics,
    byEvent: [...byEvent.entries()]
      .map(([event, count]) => ({ event, count }))
      .sort((a, b) => b.count - a.count),
    retention: retentionByCohort(inRange),
  };
}

/** Week-1 retention, cohorted by the week a visitor first appeared. */
function retentionByCohort(rows: readonly GrowthEventRow[]): RetentionMetric[] {
  const firstSeen = new Map<string, number>();
  const lastSeen = new Map<string, number>();

  for (const row of rows) {
    const time = Date.parse(row.occurred_at);
    if (!Number.isFinite(time)) continue;
    const prevFirst = firstSeen.get(row.visitor_hash);
    if (prevFirst === undefined || time < prevFirst) firstSeen.set(row.visitor_hash, time);
    const prevLast = lastSeen.get(row.visitor_hash);
    if (prevLast === undefined || time > prevLast) lastSeen.set(row.visitor_hash, time);
  }

  const cohorts = new Map<string, { visitors: number; returning: number }>();
  for (const [visitor, first] of firstSeen) {
    const cohort = weekKey(first);
    const bucket = cohorts.get(cohort) ?? { visitors: 0, returning: 0 };
    bucket.visitors += 1;
    const last = lastSeen.get(visitor) ?? first;
    if (last > first && last <= first + 7 * 86_400_000) bucket.returning += 1;
    cohorts.set(cohort, bucket);
  }

  return [...cohorts.entries()]
    .map(([cohort, bucket]) => ({
      cohort,
      visitors: bucket.visitors,
      returning: bucket.returning,
      rate: rate(bucket.returning, bucket.visitors),
    }))
    .sort((a, b) => a.cohort.localeCompare(b.cohort));
}

function weekKey(time: number): string {
  const date = new Date(time);
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export interface MetricDelta<T> {
  current: T;
  previous: T;
  delta: T;
  deltaPercent: number | null;
}

export interface MetricComparison {
  current: GrowthMetrics;
  previous: GrowthMetrics;
  visitors: MetricDelta<number>;
  signups: MetricDelta<number>;
  activations: MetricDelta<number>;
  revenueEvents: MetricDelta<number>;
  conversionRate: MetricDelta<number | null>;
}

function delta<T>(current: T, previous: T): MetricDelta<T> {
  const percent =
    typeof current === "number" && typeof previous === "number"
      ? previous === 0
        ? current === 0
          ? 0
          : null
        : Number((((current - previous) / previous) * 100).toFixed(2))
      : null;
  const value =
    typeof current === "number" && typeof previous === "number"
      ? (current - previous as number)
      : (previous as T);
  return { current, previous, delta: value as T, deltaPercent: percent };
}

export function compareMetrics(
  current: GrowthMetrics,
  previous: GrowthMetrics,
): MetricComparison {
  return {
    current,
    previous,
    visitors: delta(current.visitors, previous.visitors),
    signups: delta(current.signups, previous.signups),
    activations: delta(current.activations, previous.activations),
    revenueEvents: delta(current.revenueEvents, previous.revenueEvents),
    conversionRate: delta(current.conversionRate, previous.conversionRate),
  };
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** One CSV with a section column, suitable for a portfolio appendix. */
export function growthMetricsToCsv(metrics: GrowthMetrics): string {
  const header = ["section", "date", "key", "visitors", "sessions", "pageviews", "signups", "activations"];
  const lines = [header.join(",")];

  for (const row of metrics.byDay) {
    lines.push(
      [
        "daily",
        row.date,
        "",
        row.visitors,
        row.sessions,
        row.pageviews,
        row.signups,
        row.activations,
      ].map(csvCell).join(","),
    );
  }
  for (const row of metrics.bySource) {
    lines.push(
      ["source", "", row.source, row.visitors, "", "", row.signups, row.activations]
        .map(csvCell)
        .join(","),
    );
  }
  for (const row of metrics.byCampaign) {
    lines.push(
      [
        "campaign",
        "",
        `${row.campaign} (${row.source} / ${row.medium})`,
        row.visitors,
        "",
        "",
        row.signups,
        row.activations,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  for (const row of metrics.retention) {
    lines.push(
      ["retention", row.cohort, `${row.returning}/${row.visitors}`, "", "", "", "", ""]
        .map(csvCell)
        .join(","),
    );
  }

  return lines.join("\n");
}

/** Human-readable, portfolio-safe summary. No fabricated claims. */
export function growthReportMarkdown(
  metrics: GrowthMetrics,
  comparison?: MetricComparison,
): string {
  const lines = [
    `# Relay growth report`,
    ``,
    `Period: ${metrics.from} to ${metrics.to} (UTC).`,
    ``,
    `## Headline`,
    ``,
    `- Visitors: ${metrics.visitors}`,
    `- Sessions: ${metrics.sessions}`,
    `- Page views: ${metrics.pageviews}`,
    `- Signups: ${metrics.signups}`,
    `- Activations: ${metrics.activations}`,
    `- Revenue events: ${metrics.revenueEvents}`,
    `- Visitor-to-signup: ${metrics.conversionRate ?? "n/a"}%`,
    `- Visitor-to-activation: ${metrics.activationRate ?? "n/a"}%`,
  ];

  if (comparison) {
    lines.push(
      ``,
      `## Week-over-week comparison`,
      ``,
      `- Visitors: ${comparison.visitors.delta >= 0 ? "+" : ""}${comparison.visitors.delta} (${comparison.visitors.deltaPercent ?? "n/a"}%)`,
      `- Signups: ${comparison.signups.delta >= 0 ? "+" : ""}${comparison.signups.delta} (${comparison.signups.deltaPercent ?? "n/a"}%)`,
      `- Activations: ${comparison.activations.delta >= 0 ? "+" : ""}${comparison.activations.delta} (${comparison.activations.deltaPercent ?? "n/a"}%)`,
      `- Revenue events: ${comparison.revenueEvents.delta >= 0 ? "+" : ""}${comparison.revenueEvents.delta} (${comparison.revenueEvents.deltaPercent ?? "n/a"}%)`,
    );
  }

  lines.push(``, `## Traffic sources`, ``);
  if (metrics.bySource.length === 0) lines.push(`- No attributed traffic recorded.`);
  for (const row of metrics.bySource) {
    lines.push(`- ${row.source}: ${row.visitors} visitors, ${row.signups} signups`);
  }

  lines.push(``, `## Campaigns`, ``);
  if (metrics.byCampaign.length === 0) lines.push(`- No campaign traffic recorded.`);
  for (const row of metrics.byCampaign) {
    lines.push(
      `- ${row.campaign} (${row.source} / ${row.medium}): ${row.visitors} visitors, ${row.signups} signups, ${row.activations} activations`,
    );
  }

  lines.push(``, `## Visitor return (7 days)`, ``);
  if (metrics.retention.length === 0) lines.push(`- No cohorts in range.`);
  for (const row of metrics.retention) {
    lines.push(
      `- ${row.cohort}: ${row.returning}/${row.visitors} anonymous visitors returned within 7 days (${row.rate ?? "n/a"}%). This is site return, not product-user retention.`,
    );
  }

  lines.push(
    ``,
    `---`,
    `Generated from first-party analytics. Excludes bots, internal traffic and test accounts.`,
  );

  return lines.join("\n");
}
