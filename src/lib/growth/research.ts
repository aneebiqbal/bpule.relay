/**
 * Evidence-backed growth research.
 *
 * The engine does two things, in order:
 *
 *   1. Reads permitted public sources — the product's own site and the public
 *      sites of its recorded competitors — and keeps a short, cited excerpt of
 *      what each actually says. Fetch failures are recorded as gaps, never
 *      silently dropped.
 *   2. Asks the model to turn that evidence plus the product profile into
 *      concrete opportunities. The prompt forbids inventing rankings, traffic or
 *      citations; every opportunity must point at one of the fetched sources or
 *      a public URL the model can name, and carries a confidence level.
 *
 * The result is stored as `growth_opportunities` in the `new` state. A human
 * approves, edits or dismisses it — the model never executes anything.
 */
import { generate, type ShapeSchema } from "@/lib/ai/runtime";
import type { GrowthProduct } from "./products";
import { sanitizeOpportunity, type OpportunityInput } from "./opportunities";

export interface ResearchSource {
  url: string;
  label: string;
  ok: boolean;
  excerpt: string;
  error?: string;
}

export interface ResearchResult {
  sources: ResearchSource[];
  opportunities: OpportunityInput[];
  partial: boolean;
}

const RESEARCH_SCHEMA: ShapeSchema = {
  opportunities: { type: "array", required: true, items: { type: "object" } },
};

const MAX_URLS = 6;
const MAX_CHARS = 12_000;

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** Fetch a public page and return a short text excerpt. Never throws. */
async function fetchSource(url: string, label: string): Promise<ResearchSource> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(8_000),
      headers: {
        "user-agent":
          "Mozilla/5.0 (compatible; RelayGrowthResearch/1.0; +https://relay.bpulse.dev)",
        accept: "text/html,application/xhtml+xml",
      },
      redirect: "follow",
    });
    if (!response.ok) {
      return { url, label, ok: false, excerpt: "", error: `HTTP ${response.status}` };
    }
    const body = await response.text();
    if (body.length > 400_000) {
      return { url, label, ok: false, excerpt: "", error: "page too large" };
    }
    const text = stripHtml(body).slice(0, MAX_CHARS);
    return { url, label, ok: Boolean(text), excerpt: text, error: text ? undefined : "no readable text" };
  } catch (error) {
    return { url, label, ok: false, excerpt: "", error: error instanceof Error ? error.message : "fetch failed" };
  }
}

/** Product site first, then competitor sites that record a public URL. */
async function collectSources(product: GrowthProduct): Promise<ResearchSource[]> {
  const urls: Array<{ url: string; label: string }> = [];
  if (product.website) urls.push({ url: product.website, label: product.name });

  for (const competitor of product.competitors) {
    if (urls.length >= MAX_URLS) break;
    const match = competitor.match(/https?:\/\/[^\s]+/i);
    if (match) urls.push({ url: match[0], label: competitor });
  }

  const results = await Promise.all(urls.map((entry) => fetchSource(entry.url, entry.label)));
  return results;
}

function sourceBlock(sources: ResearchSource[]): string {
  return sources
    .map((source) => {
      if (!source.ok) return `- ${source.label} (${source.url}): NOT READABLE — ${source.error ?? "unknown"}`;
      return `- ${source.label} (${source.url}):\n${source.excerpt || "(no readable text)"}`;
    })
    .join("\n\n");
}

/**
 * Generate opportunities for one product. Returns an empty list (never throws)
 * when no AI provider is configured, so the UI can say "research unavailable"
 * instead of inventing findings.
 */
export async function researchProduct(input: {
  product: GrowthProduct;
  repId: string;
  organizationId: string;
  kinds?: OpportunityInput["kind"][];
  skipCache?: boolean;
}): Promise<ResearchResult> {
  const { product, repId, organizationId } = input;
  const sources = await collectSources(product);
  const kinds = input.kinds ?? ["keyword", "competitor", "content_gap", "seo", "geo", "aeo", "aso"];
  const partial = sources.some((source) => !source.ok);

  const system = [
    "You are a senior growth strategist for a portfolio of software products.",
    "You produce evidence-backed, executable opportunities. You never invent traffic, rankings, reviews, downloads or citations.",
    "Every opportunity must cite a real public source using its URL, and must be something a growth specialist can actually do.",
    "Return a single JSON object only.",
  ].join(" ");

  const user = [
    `Product: ${product.name}${product.tagline ? ` — ${product.tagline}` : ""}`,
    `Website: ${product.website ?? "(none recorded)"}`,
    `Positioning: ${product.positioning ?? "(not recorded)"}`,
    `Audience: ${product.audience ?? "(not recorded)"}`,
    `Competitors: ${product.competitors.join(", ") || "(none recorded)"}`,
    `Goals: ${product.goals.join(", ") || "(none recorded)"}`,
    `Channels: ${product.channels.join(", ") || "(none recorded)"}`,
    "",
    "Public source excerpts (some may be unreadable):",
    sourceBlock(sources),
    "",
    `Produce up to 10 opportunities across these kinds: ${kinds.join(", ")}.`,
    "Each opportunity must have: kind, title (imperative, under 90 chars), summary (1-2 sentences),",
    "evidence (array of {source, detail, url} — at least one entry, citing a real URL),",
    "expected_impact (what changes and how you would measure it), effort (low|medium|high),",
    "priority (high|medium|low), confidence (high|medium|low), execution_steps (array of concrete steps).",
    "Do not claim a ranking or a number you cannot cite. If the evidence is thin, say so with confidence=low.",
  ].join("\n");

  try {
    const result = await generate<Record<string, unknown>>({
      task: "BACKGROUND_INTELLIGENCE",
      system,
      user,
      outputSchema: RESEARCH_SCHEMA,
      promptVersion: "growth-research-v1",
      feature: "growth_research",
      callSite: "growth/research:product",
      organizationId,
      repId,
      skipCache: input.skipCache ?? false,
      maxTokens: 4000,
      timeoutMs: 60_000,
    });

    const raw = (result.data as { opportunities?: unknown }).opportunities;
    if (!Array.isArray(raw)) return { sources, opportunities: [], partial };

    const opportunities = raw
      .map((entry) => sanitizeOpportunity(entry as Record<string, unknown>))
      .filter((entry): entry is OpportunityInput => Boolean(entry))
      .slice(0, 12);

    return { sources, opportunities, partial };
  } catch (error) {
    console.error("[growth] research generation failed:", String(error));
    return { sources, opportunities: [], partial };
  }
}
