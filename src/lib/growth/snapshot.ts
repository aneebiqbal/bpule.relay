/**
 * Baseline snapshots.
 *
 * The dashboard can compare a range against the previous period or against a
 * stored baseline. Snapshots are written by the nightly cron (and on demand by
 * an admin), so a baseline is a real point-in-time number, not a recomputation.
 */
import type { DbClient } from "@/lib/db/types";
import { GROWTH_ORGANIZATION_ID } from "./org";
import { listGrowthEventRows } from "./server";
import { summarizeGrowth, type GrowthMetrics } from "./metrics";

export interface SnapshotRow {
  snapshot_date: string;
  granularity: "day" | "week";
  metrics: GrowthMetrics;
}

function utcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const time = Date.parse(`${date}T00:00:00Z`);
  return utcDate(new Date(time + days * 86_400_000));
}

/** Write one daily snapshot. Idempotent: the unique key is (org, product, date, granularity). */
export async function buildDailySnapshot(
  client: DbClient,
  date: string,
  productKey = "relay",
): Promise<SnapshotRow | null> {
  const rows = await listGrowthEventRows(client, { from: date, to: date, productKey });
  const metrics = summarizeGrowth(rows, { from: date, to: date });
  return writeSnapshot(client, date, "day", metrics, productKey);
}

/** Write one weekly snapshot covering the 7 days ending on `weekEnding`. */
export async function buildWeeklySnapshot(
  client: DbClient,
  weekEnding: string,
  productKey = "relay",
): Promise<SnapshotRow | null> {
  const from = addDays(weekEnding, -6);
  const rows = await listGrowthEventRows(client, { from, to: weekEnding, productKey });
  const metrics = summarizeGrowth(rows, { from, to: weekEnding });
  return writeSnapshot(client, weekEnding, "week", metrics, productKey);
}

async function writeSnapshot(
  client: DbClient,
  date: string,
  granularity: "day" | "week",
  metrics: GrowthMetrics,
  productKey: string,
): Promise<SnapshotRow | null> {
  const { error } = await client.from("growth_snapshots").upsert(
    {
      organization_id: GROWTH_ORGANIZATION_ID,
      product_key: productKey,
      snapshot_date: date,
      granularity,
      metrics,
    },
    { onConflict: "organization_id,product_key,snapshot_date,granularity" },
  );
  if (error) {
    console.error("[growth] snapshot write failed:", error.message);
    return null;
  }
  return { snapshot_date: date, granularity, metrics };
}

/** The most recent weekly baseline strictly before `beforeDate`. */
export async function getBaselineSnapshot(
  client: DbClient,
  beforeDate: string,
  productKey = "relay",
): Promise<SnapshotRow | null> {
  const { data, error } = await client
    .from("growth_snapshots")
    .select("snapshot_date, granularity, metrics")
    .eq("organization_id", GROWTH_ORGANIZATION_ID)
    .eq("product_key", productKey)
    .eq("granularity", "week")
    .lt("snapshot_date", beforeDate)
    .order("snapshot_date", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("[growth] baseline read failed:", error.message);
    return null;
  }
  if (!data) return null;
  return data as SnapshotRow;
}

/** All snapshots in a date range, oldest first. */
export async function listSnapshots(
  client: DbClient,
  from: string,
  to: string,
  productKey = "relay",
): Promise<SnapshotRow[]> {
  const { data, error } = await client
    .from("growth_snapshots")
    .select("snapshot_date, granularity, metrics")
    .eq("organization_id", GROWTH_ORGANIZATION_ID)
    .eq("product_key", productKey)
    .gte("snapshot_date", from)
    .lte("snapshot_date", to)
    .order("snapshot_date", { ascending: true });
  if (error) {
    console.error("[growth] snapshot list failed:", error.message);
    return [];
  }
  return (data ?? []) as SnapshotRow[];
}
