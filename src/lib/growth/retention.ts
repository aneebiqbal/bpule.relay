/**
 * Visitor-return cohorts, done correctly.
 *
 * V1 computed each visitor's first appearance *inside the selected range*, so a
 * returning visitor who first arrived before the range was mis-cohorted, and a
 * single-visit visitor could be counted as returning. This reads the visitor's
 * real first appearance across the recent history, counts a return only when a
 * later, distinct day falls within 7 days, and marks cohorts that have not yet
 * had a full 7-day window as immature instead of presenting them as real rates.
 *
 * This is anonymous site return, not product-user retention.
 */
import type { DbClient } from "@/lib/db/types";
import { GROWTH_ORGANIZATION_ID } from "./org";

export interface RetentionCohort {
  cohort: string;
  visitors: number;
  returning: number;
  rate: number | null;
  /** False when the cohort has not yet had a full 7-day window. */
  matured: boolean;
}

const DAY_MS = 86_400_000;

function dayKey(iso: string): number {
  const time = Date.parse(iso);
  return Number.isFinite(time) ? Math.floor(time / DAY_MS) : NaN;
}

function weekKey(day: number): string {
  const date = new Date(day * DAY_MS);
  const weekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - weekday);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export async function buildRetentionReport(
  client: DbClient,
  productKey?: string,
  options: { weeks?: number; now?: Date } = {},
): Promise<RetentionCohort[]> {
  const weeks = options.weeks ?? 12;
  const now = options.now ?? new Date();
  const from = new Date(now.getTime() - weeks * 7 * DAY_MS).toISOString();

  const builder = client
    .from("growth_events")
    .select("visitor_hash, occurred_at")
    .eq("organization_id", GROWTH_ORGANIZATION_ID)
    .eq("excluded", false)
    .gte("occurred_at", from)
    .order("occurred_at", { ascending: true })
    .limit(200_000);
  if (productKey) builder.eq("product_key", productKey);

  const { data, error } = await builder;
  if (error) {
    console.error("[growth] retention read failed:", error.message);
    return [];
  }

  const firstDay = new Map<string, number>();
  const daysByVisitor = new Map<string, Set<number>>();

  for (const row of (data ?? []) as Array<{ visitor_hash: string; occurred_at: string }>) {
    const day = dayKey(row.occurred_at);
    if (!Number.isFinite(day)) continue;
    const previous = firstDay.get(row.visitor_hash);
    if (previous === undefined || day < previous) firstDay.set(row.visitor_hash, day);
    if (!daysByVisitor.has(row.visitor_hash)) daysByVisitor.set(row.visitor_hash, new Set());
    daysByVisitor.get(row.visitor_hash)!.add(day);
  }

  const todayDay = Math.floor(now.getTime() / DAY_MS);
  const cohorts = new Map<string, { visitors: number; returning: number; matured: boolean }>();

  for (const [visitor, first] of firstDay) {
    const cohort = weekKey(first);
    const bucket = cohorts.get(cohort) ?? { visitors: 0, returning: 0, matured: first <= todayDay - 7 };
    bucket.visitors += 1;
    const days = daysByVisitor.get(visitor);
    const returned = days
      ? [...days].some((day) => day > first && day <= first + 7)
      : false;
    if (returned) bucket.returning += 1;
    cohorts.set(cohort, bucket);
  }

  return [...cohorts.entries()]
    .map(([cohort, bucket]) => ({
      cohort,
      visitors: bucket.visitors,
      returning: bucket.returning,
      rate: bucket.visitors > 0 ? Number(((bucket.returning / bucket.visitors) * 100).toFixed(2)) : null,
      matured: bucket.matured,
    }))
    .sort((a, b) => a.cohort.localeCompare(b.cohort));
}
