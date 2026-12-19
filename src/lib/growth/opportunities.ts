/**
 * Growth opportunities — the evidence-backed research record.
 *
 * An opportunity is one actionable finding: a keyword to target, a competitor
 * move, a content gap, or an SEO/GEO/AEO/ASO improvement. Every claim carries
 * its public source in `evidence`; nothing is stored as a bare assertion or a
 * invented ranking. A human approves or dismisses before work starts, which is
 * why `status` is explicit.
 *
 * Writes go through the signed-in user's client (RLS boundary).
 */
import type { DbClient } from "@/lib/db/types";
import { GROWTH_ORGANIZATION_ID } from "./org";

export type OpportunityKind =
  | "keyword"
  | "competitor"
  | "content_gap"
  | "seo"
  | "geo"
  | "aeo"
  | "aso";

export type OpportunityStatus = "new" | "approved" | "active" | "done" | "dismissed";
export type OpportunityPriority = "high" | "medium" | "low";
export type OpportunityEffort = "low" | "medium" | "high";
export type OpportunityConfidence = "high" | "medium" | "low";

export interface OpportunityEvidence {
  source: string;
  detail: string;
  url?: string;
}

export interface GrowthOpportunity {
  id: string;
  product_key: string;
  kind: OpportunityKind;
  title: string;
  summary: string | null;
  evidence: OpportunityEvidence[];
  expected_impact: string | null;
  effort: OpportunityEffort | null;
  priority: OpportunityPriority | null;
  confidence: OpportunityConfidence | null;
  status: OpportunityStatus;
  execution_steps: string[];
  source_url: string | null;
  created_at: string;
}

export interface OpportunityInput {
  kind: OpportunityKind;
  title: string;
  summary?: string;
  evidence?: OpportunityEvidence[];
  expected_impact?: string;
  effort?: OpportunityEffort;
  priority?: OpportunityPriority;
  confidence?: OpportunityConfidence;
  execution_steps?: string[];
  source_url?: string;
}

const KINDS: OpportunityKind[] = ["keyword", "competitor", "content_gap", "seo", "geo", "aeo", "aso"];
const STATUSES: OpportunityStatus[] = ["new", "approved", "active", "done", "dismissed"];
const PRIORITIES: OpportunityPriority[] = ["high", "medium", "low"];
const EFFORTS: OpportunityEffort[] = ["low", "medium", "high"];
const CONFIDENCE: OpportunityConfidence[] = ["high", "medium", "low"];

function text(value: unknown, max = 1200): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function evidence(value: unknown): OpportunityEvidence[] {
  if (!Array.isArray(value)) return [];
  const out: OpportunityEvidence[] = [];
  for (const entry of value.slice(0, 20)) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const source = text(record.source, 200);
    const detail = text(record.detail, 800);
    if (!source && !detail) continue;
    out.push({ source: source ?? "source", detail: detail ?? "", url: text(record.url, 500) ?? undefined });
  }
  return out;
}

function steps(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => text(entry, 500))
    .filter((entry): entry is string => Boolean(entry))
    .slice(0, 20);
}

const COLUMNS =
  "id, product_key, kind, title, summary, evidence, expected_impact, effort, priority, confidence, status, execution_steps, source_url, created_at";

export function sanitizeOpportunity(input: Record<string, unknown>): OpportunityInput | null {
  const kind = (KINDS as string[]).includes(input.kind as string) ? (input.kind as OpportunityKind) : null;
  const title = text(input.title, 300);
  if (!kind || !title) return null;
  const effort = (EFFORTS as string[]).includes(input.effort as string)
    ? (input.effort as OpportunityEffort)
    : undefined;
  const priority = (PRIORITIES as string[]).includes(input.priority as string)
    ? (input.priority as OpportunityPriority)
    : undefined;
  const confidence = (CONFIDENCE as string[]).includes(input.confidence as string)
    ? (input.confidence as OpportunityConfidence)
    : undefined;
  return {
    kind,
    title,
    summary: text(input.summary) ?? undefined,
    evidence: evidence(input.evidence),
    expected_impact: text(input.expected_impact) ?? undefined,
    effort,
    priority,
    confidence,
    execution_steps: steps(input.execution_steps),
    source_url: text(input.source_url) ?? undefined,
  };
}

export async function listOpportunities(
  client: DbClient,
  productKey?: string,
  status?: OpportunityStatus,
): Promise<GrowthOpportunity[]> {
  const builder = client
    .from("growth_opportunities")
    .select(COLUMNS)
    .eq("organization_id", GROWTH_ORGANIZATION_ID)
    .order("created_at", { ascending: false })
    .limit(200);
  if (productKey) builder.eq("product_key", productKey);
  if (status) builder.eq("status", status);
  const { data, error } = await builder;
  if (error) {
    console.error("[growth] opportunity list failed:", error.message);
    return [];
  }
  return (data ?? []) as GrowthOpportunity[];
}

export async function getOpportunity(
  client: DbClient,
  id: string,
): Promise<GrowthOpportunity | null> {
  const { data, error } = await client
    .from("growth_opportunities")
    .select(COLUMNS)
    .eq("organization_id", GROWTH_ORGANIZATION_ID)
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[growth] opportunity read failed:", error.message);
    return null;
  }
  return (data as GrowthOpportunity | null) ?? null;
}

export async function createOpportunity(
  client: DbClient,
  repId: string,
  productKey: string,
  input: OpportunityInput,
): Promise<string | null> {
  const { data, error } = await client
    .from("growth_opportunities")
    .insert({
      organization_id: GROWTH_ORGANIZATION_ID,
      product_key: productKey,
      kind: input.kind,
      title: input.title,
      summary: input.summary ?? null,
      evidence: input.evidence ?? [],
      expected_impact: input.expected_impact ?? null,
      effort: input.effort ?? null,
      priority: input.priority ?? null,
      confidence: input.confidence ?? null,
      status: "new",
      execution_steps: input.execution_steps ?? [],
      source_url: input.source_url ?? null,
      created_by: repId,
    })
    .select("id")
    .maybeSingle();
  if (error) {
    console.error("[growth] opportunity insert failed:", error.message);
    return null;
  }
  return String(data?.id ?? "") || null;
}

/** Human approval is explicit. Only a valid transition is accepted. */
export async function setOpportunityStatus(
  client: DbClient,
  id: string,
  status: OpportunityStatus,
): Promise<boolean> {
  if (!STATUSES.includes(status)) return false;
  const { error } = await client
    .from("growth_opportunities")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("organization_id", GROWTH_ORGANIZATION_ID);
  if (error) {
    console.error("[growth] opportunity status update failed:", error.message);
    return false;
  }
  return true;
}

/** Replace the execution steps (used by AI-assisted preparation). */
export async function setOpportunitySteps(
  client: DbClient,
  id: string,
  executionSteps: string[],
): Promise<boolean> {
  const { error } = await client
    .from("growth_opportunities")
    .update({ execution_steps: executionSteps, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("organization_id", GROWTH_ORGANIZATION_ID);
  if (error) {
    console.error("[growth] opportunity steps update failed:", error.message);
    return false;
  }
  return true;
}
