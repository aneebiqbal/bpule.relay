/**
 * Server-side growth ingestion and reads.
 *
 * Ingestion runs on the service client (no RLS identity) because the events come
 * from anonymous browsers. It is only reachable through the validated API route,
 * never from the browser. Reads run on the signed-in admin's client, so the RLS
 * policy on each table is the authorization boundary.
 */
import { createHash } from "node:crypto";
import { createServiceSupabase } from "@/lib/supabase/service";
import type { DbClient } from "@/lib/db/types";
import { GROWTH_ORGANIZATION_ID } from "./org";
import { toGrowthEventName } from "./events";
import {
  deviceClassFromUserAgent,
  exclusionConfigFromEnv,
  normalizeUtm,
  referrerHost,
  resolveExclusion,
  type ExclusionReason,
} from "./filter";
import type { GrowthEventRow } from "./metrics";

/** Stable salt for visitor hashes. Set once in production and never rotate. */
export function growthHashSecret(env: NodeJS.ProcessEnv = process.env): string {
  return env.RELAY_GROWTH_HASH_SECRET ?? "relay-growth-dev-salt";
}

export function hashIdentity(raw: string, secret = growthHashSecret()): string {
  return createHash("sha256").update(`${secret}:${raw}`).digest("hex").slice(0, 32);
}

/** Client IP from the proxy headers the deployment already terminates. */
export function clientIp(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return headers.get("x-real-ip") ?? null;
}

export interface IngestInput {
  event: string;
  properties?: Record<string, unknown>;
  visitorId?: string | null;
  sessionId?: string | null;
  email?: string | null;
  repId?: string | null;
  isTest?: boolean;
  userAgent?: string | null;
  referrer?: string | null;
  pagePath?: string | null;
  landingPath?: string | null;
  utm?: Record<string, unknown> | null;
  headers?: Headers;
  occurredAt?: string;
}

export interface IngestResult {
  inserted: boolean;
  excludedReason: ExclusionReason | null;
  event: string;
}

const MAX_PROPERTIES = 500;

function sanitizeProperties(
  properties: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!properties) return out;
  for (const [key, value] of Object.entries(properties)) {
    if (value === undefined || value === null) continue;
    if (key.length > 80) continue;
    if (typeof value === "string") {
      out[key] = value.slice(0, MAX_PROPERTIES);
    } else if (typeof value === "number" || typeof value === "boolean") {
      out[key] = value;
    }
  }
  return out;
}

/** Validate and persist one growth event. Never throws for bad input. */
export async function ingestGrowthEvent(input: IngestInput): Promise<IngestResult> {
  const eventName = toGrowthEventName(input.event);
  const config = exclusionConfigFromEnv();
  const headers = input.headers;
  const exclusion = resolveExclusion({
    userAgent: input.userAgent ?? headers?.get("user-agent") ?? null,
    ip: headers ? clientIp(headers) : null,
    hostname: headers?.get("host")?.split(":")[0] ?? null,
    email: input.email ?? null,
    isTest: input.isTest ?? input.properties?.isTest === true,
    internalHostnames: config.internalHostnames,
    internalIps: config.internalIps,
    testEmailDomains: config.testEmailDomains,
  });

  const visitorRaw = input.visitorId ?? input.sessionId ?? "anonymous";
  const visitorHash = hashIdentity(visitorRaw);
  const sessionHash = input.sessionId ? hashIdentity(`session:${input.sessionId}`) : null;
  const utm = normalizeUtm(input.utm ?? input.properties);

  const row: Record<string, unknown> = {
    organization_id: GROWTH_ORGANIZATION_ID,
    occurred_at: input.occurredAt ?? new Date().toISOString(),
    event_name: eventName,
    visitor_hash: visitorHash,
    session_hash: sessionHash,
    page_path: input.pagePath ?? input.properties?.page_path ?? null,
    landing_path: input.landingPath ?? input.properties?.landing_path ?? null,
    device_class: deviceClassFromUserAgent(input.userAgent ?? headers?.get("user-agent") ?? null),
    rep_id: input.repId ?? null,
    metadata: sanitizeProperties(input.properties),
    excluded: exclusion !== null,
    excluded_reason: exclusion,
    ...utm,
    referrer_host: referrerHost(input.referrer ?? null),
  };

  if (exclusion !== null) {
    // Excluded hits are not stored. The reason is returned so the route can
    // report the filter rate without retaining bot or internal traffic.
    return { inserted: false, excludedReason: exclusion, event: eventName };
  }

  try {
    const client = createServiceSupabase();
    const { error } = await client.from("growth_events").insert(row);
    if (error) {
      console.error("[growth] insert failed:", error.message);
      return { inserted: false, excludedReason: null, event: eventName };
    }
    return { inserted: true, excludedReason: null, event: eventName };
  } catch (error) {
    console.error("[growth] ingest error:", String(error));
    return { inserted: false, excludedReason: null, event: eventName };
  }
}

export interface GrowthQuery {
  from: string;
  to: string;
  organizationId?: string;
  limit?: number;
}

/** Read included events for the dashboard. Uses the signed-in admin's client. */
export async function listGrowthEventRows(
  client: DbClient,
  query: GrowthQuery,
): Promise<GrowthEventRow[]> {
  const orgId = query.organizationId ?? GROWTH_ORGANIZATION_ID;
  const builder = client
    .from("growth_events")
    .select(
      "event_name, occurred_at, visitor_hash, session_hash, utm_source, utm_medium, utm_campaign, utm_content, utm_term, referrer_host, page_path, landing_path, device_class, metadata",
    )
    .eq("organization_id", orgId)
    .eq("excluded", false)
    .gte("occurred_at", `${query.from}T00:00:00.000Z`)
    .lte("occurred_at", `${query.to}T23:59:59.999Z`)
    .order("occurred_at", { ascending: true });

  const { data, error } = await (query.limit ? builder.limit(query.limit) : builder);
  if (error) {
    console.error("[growth] query failed:", error.message);
    return [];
  }
  return (data ?? []) as GrowthEventRow[];
}

export interface GrowthFreshness {
  /** Most recent included event, by the time it happened. */
  lastEventAt: string | null;
  /** Most recent included event, by the time Relay received it. */
  lastReceivedAt: string | null;
}

/**
 * Data freshness separates "zero because there was no activity" from "zero
 * because nothing is being collected". The dashboard surfaces this instead of
 * presenting an empty chart as a real zero.
 */
export async function getGrowthFreshness(client: DbClient): Promise<GrowthFreshness> {
  const { data, error } = await client
    .from("growth_events")
    .select("occurred_at, received_at")
    .eq("organization_id", GROWTH_ORGANIZATION_ID)
    .eq("excluded", false)
    .order("received_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("[growth] freshness read failed:", error.message);
    return { lastEventAt: null, lastReceivedAt: null };
  }
  if (!data) return { lastEventAt: null, lastReceivedAt: null };
  return {
    lastEventAt: data.occurred_at ?? null,
    lastReceivedAt: data.received_at ?? null,
  };
}

export interface SeoMetadataRow {
  page_path: string;
  title: string | null;
  description: string | null;
  canonical_path: string | null;
  og_title: string | null;
  og_description?: string | null;
  og_image?: string | null;
  robots_index: boolean;
}

export async function listSeoMetadata(client: DbClient): Promise<SeoMetadataRow[]> {
  const { data, error } = await client
    .from("seo_page_metadata")
    .select("page_path, title, description, canonical_path, og_title, og_description, og_image, robots_index")
    .eq("organization_id", GROWTH_ORGANIZATION_ID)
    .order("page_path", { ascending: true });
  if (error) {
    console.error("[seo] metadata read failed:", error.message);
    return [];
  }
  return (data ?? []) as SeoMetadataRow[];
}

export interface SeoMetadataUpdate {
  pagePath: string;
  title?: string;
  description?: string;
  canonicalPath?: string;
  ogTitle?: string;
  ogDescription?: string;
  ogImage?: string;
  robotsIndex?: boolean;
}

export async function upsertSeoMetadata(
  client: DbClient,
  repId: string,
  update: SeoMetadataUpdate,
): Promise<boolean> {
  const { error } = await client.from("seo_page_metadata").upsert(
    {
      organization_id: GROWTH_ORGANIZATION_ID,
      page_path: update.pagePath,
      title: update.title ?? null,
      description: update.description ?? null,
      canonical_path: update.canonicalPath ?? null,
      og_title: update.ogTitle ?? null,
      og_description: update.ogDescription ?? null,
      og_image: update.ogImage ?? null,
      robots_index: update.robotsIndex ?? true,
      updated_by: repId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "organization_id,page_path" },
  );
  if (error) {
    console.error("[seo] metadata write failed:", error.message);
    return false;
  }
  return true;
}
