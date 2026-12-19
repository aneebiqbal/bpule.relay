/**
 * Growth product registry.
 *
 * One row per product in the portfolio (Breakthrough Pulse, Relay, Clipdesk,
 * Mythos, TreeWallet, …). The profile is qualitative and human-editable:
 * positioning, audience, competitors, goals and channels. It never stores a
 * metric — those live in growth_events and are computed, not typed in.
 *
 * Reads and writes go through the signed-in user's client, so the RLS policy
 * (`has_relay_growth_access()`) is the authorization boundary.
 */
import type { DbClient } from "@/lib/db/types";
import { GROWTH_ORGANIZATION_ID } from "./org";

export type GrowthProductStatus = "active" | "paused" | "sunset";

export interface GrowthProduct {
  id: string;
  product_key: string;
  name: string;
  tagline: string | null;
  website: string | null;
  positioning: string | null;
  audience: string | null;
  competitors: string[];
  goals: string[];
  channels: string[];
  status: GrowthProductStatus;
  sort_order: number;
}

export interface GrowthProductInput {
  name?: string;
  tagline?: string;
  website?: string;
  positioning?: string;
  audience?: string;
  competitors?: string[];
  goals?: string[];
  channels?: string[];
  status?: GrowthProductStatus;
  sort_order?: number;
}

const STATUSES: GrowthProductStatus[] = ["active", "paused", "sunset"];

function text(value: unknown, max = 1000): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

/** Accept a string, an array, or a comma-separated string; always return clean strings. */
export function toStringArray(value: unknown, max = 40): string[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(/\n|,/) : [];
  return raw
    .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
    .filter(Boolean)
    .slice(0, max);
}

function row(input: Record<string, unknown>): GrowthProduct {
  return {
    id: String(input.id),
    product_key: String(input.product_key),
    name: String(input.name),
    tagline: (input.tagline as string) ?? null,
    website: (input.website as string) ?? null,
    positioning: (input.positioning as string) ?? null,
    audience: (input.audience as string) ?? null,
    competitors: Array.isArray(input.competitors) ? (input.competitors as string[]) : [],
    goals: Array.isArray(input.goals) ? (input.goals as string[]) : [],
    channels: Array.isArray(input.channels) ? (input.channels as string[]) : [],
    status: (STATUSES as string[]).includes(input.status as string)
      ? (input.status as GrowthProductStatus)
      : "active",
    sort_order: typeof input.sort_order === "number" ? input.sort_order : 0,
  };
}

export async function listGrowthProducts(client: DbClient): Promise<GrowthProduct[]> {
  const { data, error } = await client
    .from("growth_products")
    .select(
      "id, product_key, name, tagline, website, positioning, audience, competitors, goals, channels, status, sort_order",
    )
    .eq("organization_id", GROWTH_ORGANIZATION_ID)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });
  if (error) {
    console.error("[growth] product list failed:", error.message);
    return [];
  }
  return ((data ?? []) as Record<string, unknown>[]).map(row);
}

export async function getGrowthProduct(
  client: DbClient,
  productKey: string,
): Promise<GrowthProduct | null> {
  const { data, error } = await client
    .from("growth_products")
    .select(
      "id, product_key, name, tagline, website, positioning, audience, competitors, goals, channels, status, sort_order",
    )
    .eq("organization_id", GROWTH_ORGANIZATION_ID)
    .eq("product_key", productKey)
    .maybeSingle();
  if (error) {
    console.error("[growth] product read failed:", error.message);
    return null;
  }
  return (data as GrowthProduct | null) ?? null;
}

/** Create or update a product profile. Returns false on a validation failure. */
export async function upsertGrowthProduct(
  client: DbClient,
  productKey: string,
  input: GrowthProductInput,
): Promise<boolean> {
  const key = text(productKey, 80);
  if (!key) return false;

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.name !== undefined) {
    const name = text(input.name, 120);
    if (!name) return false;
    patch.name = name;
  }
  if (input.tagline !== undefined) patch.tagline = text(input.tagline);
  if (input.website !== undefined) patch.website = text(input.website);
  if (input.positioning !== undefined) patch.positioning = text(input.positioning);
  if (input.audience !== undefined) patch.audience = text(input.audience);
  if (input.competitors !== undefined) patch.competitors = toStringArray(input.competitors);
  if (input.goals !== undefined) patch.goals = toStringArray(input.goals);
  if (input.channels !== undefined) patch.channels = toStringArray(input.channels);
  if (input.status !== undefined) {
    if (!STATUSES.includes(input.status)) return false;
    patch.status = input.status;
  }
  if (input.sort_order !== undefined && Number.isFinite(Number(input.sort_order))) {
    patch.sort_order = Math.trunc(Number(input.sort_order));
  }

  const existing = await getGrowthProduct(client, key);
  if (!existing) {
    const { error } = await client.from("growth_products").insert({
      organization_id: GROWTH_ORGANIZATION_ID,
      product_key: key,
      name: text(input.name, 120) ?? key,
      ...patch,
    });
    if (error) {
      console.error("[growth] product insert failed:", error.message);
      return false;
    }
    return true;
  }

  const { error } = await client
    .from("growth_products")
    .update(patch)
    .eq("id", existing.id)
    .eq("organization_id", GROWTH_ORGANIZATION_ID);
  if (error) {
    console.error("[growth] product update failed:", error.message);
    return false;
  }
  return true;
}

/** The product keys that actually have analytics rows, for honest comparisons. */
export async function listProductsWithActivity(client: DbClient): Promise<string[]> {
  const { data, error } = await client
    .from("growth_events")
    .select("product_key")
    .eq("organization_id", GROWTH_ORGANIZATION_ID)
    .eq("excluded", false)
    .limit(1000);
  if (error) {
    console.error("[growth] product activity read failed:", error.message);
    return [];
  }
  return [...new Set((data ?? []).map((entry) => String(entry.product_key)))];
}
