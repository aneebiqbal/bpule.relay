import { NextResponse } from "next/server";
import { assertGrowthAccessAPI, GrowthAuthError } from "@/lib/auth/growth";
import { createScoutStore } from "@/lib/store";
import { generate, type ShapeSchema } from "@/lib/ai/runtime";
import { getGrowthProduct } from "@/lib/growth/products";
import { upsertMarketingRow } from "@/lib/growth/marketing";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

function fail(error: unknown): NextResponse {
  if (error instanceof GrowthAuthError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
}

const EXPERIMENT_SCHEMA: ShapeSchema = {
  title: { type: "string", required: true },
  hypothesis: { type: "string", required: true },
  change_summary: { type: "string", required: true },
  metric: { type: "string", required: true },
  start_date: { type: "string", required: false },
  end_date: { type: "string", required: false },
  baseline_value: { type: "string", required: false },
  notes: { type: "string", required: false },
};

const KEYWORDS_SCHEMA: ShapeSchema = {
  keywords: { type: "array", required: true, items: { type: "object" } },
};

const CONTENT_SCHEMA: ShapeSchema = {
  title: { type: "string", required: true },
  channel: { type: "string", required: true },
  publish_date: { type: "string", required: false },
  notes: { type: "string", required: false },
};

function profileBlock(product: Awaited<ReturnType<typeof getGrowthProduct>>): string {
  if (!product) return "";
  return [
    `Product: ${product.name}${product.tagline ? ` — ${product.tagline}` : ""}`,
    `Positioning: ${product.positioning ?? "(not recorded)"}`,
    `Audience: ${product.audience ?? "(not recorded)"}`,
    `Competitors: ${product.competitors.join(", ") || "(none recorded)"}`,
    `Goals: ${product.goals.join(", ") || "(none recorded)"}`,
    `Channels: ${product.channels.join(", ") || "(none recorded)"}`,
  ].join("\n");
}

function text(value: unknown, max = 500): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function date(value: unknown): string | undefined {
  const cleaned = text(value, 20);
  return cleaned && /^\d{4}-\d{2}-\d{2}$/.test(cleaned) ? cleaned : undefined;
}

/**
 * AI-assisted preparation for the marketing workflow.
 *
 * The model only drafts. Everything it returns is written in a review state
 * (`awaiting_approval` / `drafting` / `researching`) and a human approves before
 * it runs. Nothing is published or executed here.
 */
export async function POST(request: Request) {
  let auth: { repId: string; orgId: string };
  try {
    auth = await assertGrowthAccessAPI();
  } catch (error) {
    return fail(error);
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const productKey = typeof body.product === "string" && body.product ? body.product : "relay";
  const kind = body.kind === "keywords" || body.kind === "content" ? body.kind : "experiment";
  const today = new Date().toISOString().slice(0, 10);

  const store = await createScoutStore();
  const client = store.getSupabaseClient();
  const product = await getGrowthProduct(client, productKey);
  if (!product) return NextResponse.json({ error: "Unknown product." }, { status: 404 });

  const system =
    "You are a senior growth strategist. You draft practical, evidence-aware marketing work. " +
    "Never invent traffic, rankings, reviews or citations. Return a single JSON object only.";

  try {
    if (kind === "experiment") {
      const result = await generate<Record<string, unknown>>({
        task: "BACKGROUND_INTELLIGENCE",
        system,
        user: [
          profileBlock(product),
          `Today's date is ${today}.`,
          "",
          "Draft ONE concrete experiment a growth specialist can run this month.",
          "It must have a measurable metric, a baseline to compare against, and a realistic 2-4 week window that starts today or later.",
          "Return title, hypothesis, change_summary, metric, start_date (YYYY-MM-DD), end_date (YYYY-MM-DD), baseline_value, notes.",
        ].join("\n"),
        outputSchema: EXPERIMENT_SCHEMA,
        promptVersion: "growth-prepare-experiment-v1",
        feature: "growth_prepare",
        callSite: "growth/prepare:experiment",
        organizationId: auth.orgId,
        repId: auth.repId,
        maxTokens: 1200,
      });

      const data = result.data as Record<string, unknown>;
      const title = text(data.title, 300);
      if (!title) return NextResponse.json({ error: "The model returned an empty draft." }, { status: 502 });

      const ok = await upsertMarketingRow(
        client,
        "marketing_experiments",
        auth.repId,
        null,
        {
          title,
          hypothesis: text(data.hypothesis),
          change_summary: text(data.change_summary),
          metric: text(data.metric, 200),
          start_date: date(data.start_date),
          end_date: date(data.end_date),
          baseline_value: text(data.baseline_value, 100),
          notes: text(data.notes),
          status: "awaiting_approval",
        },
        productKey,
      );
      if (!ok) return NextResponse.json({ error: "Could not save the draft." }, { status: 500 });
      return NextResponse.json({ ok: true, kind, saved: 1, status: "awaiting_approval" });
    }

    if (kind === "keywords") {
      const result = await generate<Record<string, unknown>>({
        task: "BACKGROUND_INTELLIGENCE",
        system,
        user: [
          profileBlock(product),
          "",
          "Propose up to 10 target keywords for this product's website and docs.",
          "For each: keyword, intent (commercial|informational|navigational), priority (high|medium|low), target_page (a path), notes.",
          "Base them on the positioning and audience above. Do not claim search volume you cannot cite.",
        ].join("\n"),
        outputSchema: KEYWORDS_SCHEMA,
        promptVersion: "growth-prepare-keywords-v1",
        feature: "growth_prepare",
        callSite: "growth/prepare:keywords",
        organizationId: auth.orgId,
        repId: auth.repId,
        maxTokens: 2500,
      });

      const raw = (result.data as { keywords?: unknown }).keywords;
      if (!Array.isArray(raw)) return NextResponse.json({ error: "The model returned no keywords." }, { status: 502 });

      let saved = 0;
      for (const entry of raw.slice(0, 10)) {
        const item = entry as Record<string, unknown>;
        const keyword = text(item.keyword, 200);
        if (!keyword) continue;
        const ok = await upsertMarketingRow(
          client,
          "marketing_keywords",
          auth.repId,
          null,
          {
            keyword,
            intent: text(item.intent, 80),
            priority: text(item.priority, 20),
            target_page: text(item.target_page, 300),
            notes: text(item.notes),
            status: "researching",
          },
          productKey,
        );
        if (ok) saved += 1;
      }
      return NextResponse.json({ ok: true, kind, saved });
    }

    const result = await generate<Record<string, unknown>>({
      task: "BACKGROUND_INTELLIGENCE",
      system,
      user: [
        profileBlock(product),
        `Today's date is ${today}.`,
        "",
        "Draft ONE content item for the publishing calendar: title, channel, publish_date (YYYY-MM-DD within the next 30 days), notes.",
        "It must be something the audience above would actually want, and it must be publishable by a human.",
      ].join("\n"),
      outputSchema: CONTENT_SCHEMA,
      promptVersion: "growth-prepare-content-v1",
      feature: "growth_prepare",
      callSite: "growth/prepare:content",
      organizationId: auth.orgId,
      repId: auth.repId,
      maxTokens: 1000,
    });

    const data = result.data as Record<string, unknown>;
    const title = text(data.title, 300);
    if (!title) return NextResponse.json({ error: "The model returned an empty draft." }, { status: 502 });

    const ok = await upsertMarketingRow(
      client,
      "marketing_calendar",
      auth.repId,
      null,
      {
        title,
        channel: text(data.channel, 120),
        publish_date: date(data.publish_date),
        notes: text(data.notes),
        status: "drafting",
      },
      productKey,
    );
    if (!ok) return NextResponse.json({ error: "Could not save the draft." }, { status: 500 });
    return NextResponse.json({ ok: true, kind: "content", saved: 1, status: "drafting" });
  } catch (error) {
    console.error("[growth] prepare failed:", String(error));
    return NextResponse.json(
      { error: "AI preparation unavailable. Check the provider configuration." },
      { status: 503 },
    );
  }
}
