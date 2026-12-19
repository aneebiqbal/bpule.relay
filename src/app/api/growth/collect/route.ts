import { NextResponse } from "next/server";
import { ingestGrowthEvent, clientIp } from "@/lib/growth/server";
import { isGrowthEvent } from "@/lib/growth/events";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Public growth event intake.
 *
 * Deliberately unauthenticated: the marketing site and the app both send
 * anonymous events. Safety comes from the server-side validation and exclusion
 * rules, never from trusting the client. Nothing here returns user data.
 */

const MAX_BODY = 4_000;
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 60;

const hits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const windowStart = now - WINDOW_MS;
  const recent = (hits.get(ip) ?? []).filter((time) => time > windowStart);
  recent.push(now);
  hits.set(ip, recent);
  if (recent.length > MAX_PER_WINDOW) return true;
  // Bound memory: drop empty buckets lazily.
  if (hits.size > 5_000) {
    for (const [key, value] of hits) {
      if (value.every((time) => time <= windowStart)) hits.delete(key);
    }
  }
  return false;
}

export async function POST(request: Request) {
  const ip = clientIp(request.headers) ?? "unknown";
  if (rateLimited(ip)) {
    return NextResponse.json({ ok: false, error: "rate_limited" }, { status: 429 });
  }

  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY) {
      return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413 });
    }
    body = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const event = typeof body.event === "string" ? body.event : "";
  if (!event || !isGrowthEvent(event)) {
    return NextResponse.json({ ok: false, error: "unknown_event" }, { status: 400 });
  }

  const properties =
    body.properties && typeof body.properties === "object"
      ? (body.properties as Record<string, unknown>)
      : {};

  const result = await ingestGrowthEvent({
    event,
    properties,
    visitorId: typeof body.visitorId === "string" ? body.visitorId : null,
    sessionId: typeof body.sessionId === "string" ? body.sessionId : null,
    userAgent: request.headers.get("user-agent"),
    referrer: typeof body.referrer === "string" ? body.referrer : null,
    pagePath: typeof body.pagePath === "string" ? body.pagePath : null,
    landingPath: typeof body.landingPath === "string" ? body.landingPath : null,
    utm: body.utm && typeof body.utm === "object" ? (body.utm as Record<string, unknown>) : null,
    isTest: body.isTest === true,
    productKey: typeof body.product === "string" ? body.product : null,
    headers: request.headers,
    occurredAt: typeof body.occurredAt === "string" ? body.occurredAt : undefined,
  });

  if (result.notConfigured) {
    return NextResponse.json(
      { ok: false, error: "growth_hash_secret_missing" },
      { status: 503 },
    );
  }

  return NextResponse.json(
    { ok: result.inserted, excluded: result.excludedReason ?? undefined },
    { status: result.inserted ? 201 : 200 },
  );
}
