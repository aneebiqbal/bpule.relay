/**
 * Marketing operations records.
 *
 * Keywords, experiments, AI-search visibility observations and the publishing
 * calendar. These are human-recorded research and planning data — the module
 * never invents a ranking, citation or result. An empty table means "not
 * recorded yet", and the UI says so.
 *
 * Writes go through the signed-in user's client, so the RLS policy
 * (`has_relay_growth_access()`) is the authorization boundary.
 */
import type { DbClient } from "@/lib/db/types";
import { GROWTH_ORGANIZATION_ID } from "./org";

export type MarketingTable =
  | "marketing_keywords"
  | "marketing_experiments"
  | "marketing_observations"
  | "marketing_calendar";

export const MARKETING_TABLES: MarketingTable[] = [
  "marketing_keywords",
  "marketing_experiments",
  "marketing_observations",
  "marketing_calendar",
];

const COLUMNS: Record<MarketingTable, string[]> = {
  marketing_keywords: ["keyword", "intent", "priority", "target_page", "status", "notes"],
  marketing_experiments: [
    "title",
    "hypothesis",
    "change_summary",
    "status",
    "metric",
    "start_date",
    "end_date",
    "baseline_value",
    "result_value",
    "learning",
    "evidence_url",
    "notes",
  ],
  marketing_observations: [
    "query",
    "platform",
    "brand_entity",
    "cited",
    "citation_url",
    "competitor_mentioned",
    "intent",
    "notes",
    "observed_at",
  ],
  marketing_calendar: ["title", "channel", "publish_date", "status", "owner", "url", "notes"],
};

function text(value: unknown, max = 500): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function date(value: unknown): string | null {
  const cleaned = text(value, 20);
  return cleaned && /^\d{4}-\d{2}-\d{2}$/.test(cleaned) ? cleaned : null;
}

/** Build a sanitized column set for one table. Unknown keys are ignored. */
export function sanitizeMarketingRow(
  table: MarketingTable,
  input: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const column of COLUMNS[table]) {
    const value = input[column];
    if (column === "cited") {
      if (typeof value === "boolean") out[column] = value;
      continue;
    }
    if (column === "observed_at" || column === "start_date" || column === "end_date" || column === "publish_date") {
      const parsed = date(value);
      if (parsed) out[column] = parsed;
      continue;
    }
    const cleaned = text(value);
    if (cleaned !== null) out[column] = cleaned;
  }
  return out;
}

export async function listMarketingRows(
  client: DbClient,
  table: MarketingTable,
  productKey?: string,
): Promise<Record<string, unknown>[]> {
  const builder = client
    .from(table)
    .select("*")
    .eq("organization_id", GROWTH_ORGANIZATION_ID)
    .order("created_at", { ascending: false });
  if (productKey) builder.eq("product_key", productKey);
  const { data, error } = await builder;
  if (error) {
    console.error(`[marketing] ${table} read failed:`, error.message);
    return [];
  }
  return (data ?? []) as Record<string, unknown>[];
}

export async function listAllMarketingRows(
  client: DbClient,
  productKey?: string,
): Promise<Record<MarketingTable, Record<string, unknown>[]>> {
  const entries = await Promise.all(
    MARKETING_TABLES.map(async (table) => [table, await listMarketingRows(client, table, productKey)] as const),
  );
  return Object.fromEntries(entries) as Record<MarketingTable, Record<string, unknown>[]>;
}

/** Insert or update one row. Returns false on a validation or database failure. */
export async function upsertMarketingRow(
  client: DbClient,
  table: MarketingTable,
  repId: string,
  id: string | null,
  input: Record<string, unknown>,
  productKey = "relay",
): Promise<boolean> {
  const row = sanitizeMarketingRow(table, input);
  const required = table === "marketing_keywords" ? "keyword" : "title";
  if (table === "marketing_observations") {
    if (!row.query || !row.platform) return false;
  } else if (!row[required]) {
    return false;
  }

  if (id) {
    const { error } = await client
      .from(table)
      .update({ ...row, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("organization_id", GROWTH_ORGANIZATION_ID)
      .eq("product_key", productKey);
    if (error) {
      console.error(`[marketing] ${table} update failed:`, error.message);
      return false;
    }
    return true;
  }

  const { error } = await client.from(table).insert({
    ...row,
    organization_id: GROWTH_ORGANIZATION_ID,
    product_key: productKey,
    ...(table === "marketing_experiments" ? { created_by: repId } : {}),
  });
  if (error) {
    console.error(`[marketing] ${table} insert failed:`, error.message);
    return false;
  }
  return true;
}

export async function deleteMarketingRow(
  client: DbClient,
  table: MarketingTable,
  id: string,
  productKey = "relay",
): Promise<boolean> {
  const { error } = await client
    .from(table)
    .delete()
    .eq("id", id)
    .eq("organization_id", GROWTH_ORGANIZATION_ID)
    .eq("product_key", productKey);
  if (error) {
    console.error(`[marketing] ${table} delete failed:`, error.message);
    return false;
  }
  return true;
}
