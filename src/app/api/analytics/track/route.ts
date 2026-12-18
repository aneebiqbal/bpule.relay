import { NextResponse } from "next/server";
import { ingestGrowthEvent, clientIp } from "@/lib/growth/server";
import { isGrowthEvent, toGrowthEventName } from "@/lib/growth/events";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * UX behaviour intake from src/lib/analytics/tracker.ts.
 *
 * This used to be a no-op. It now writes the same privacy-safe growth events
 * as the marketing collector, so product usage lands in the Growth Dashboard
 * with no duplicate client path.
 */
const MAX_PER_IP_WINDOW = 60;
const WINDOW_MS = 60_000;
const hits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((time) => time > now - WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > MAX_PER_IP_WINDOW;
}

export async function POST(request: Request) {
  const ip = clientIp(request.headers) ?? "unknown";
  if (rateLimited(ip)) {
    return NextResponse.json({ ok: false }, { status: 429 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const rawEvent = typeof body.event === "string" ? body.event : "";
  const event = toGrowthEventName(rawEvent);
  if (!rawEvent || !isGrowthEvent(event)) {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const metadata =
    body.metadata && typeof body.metadata === "object"
      ? (body.metadata as Record<string, unknown>)
      : {};

  const properties: Record<string, unknown> = { ...metadata };
  if (typeof body.channel === "string") properties.channel = body.channel;
  if (typeof body.durationMs === "number") properties.durationMs = body.durationMs;
  if (typeof body.leadId === "string") properties.leadId = body.leadId;
  if (typeof body.jobId === "string") properties.jobId = body.jobId;

  if (process.env.NODE_ENV === "development") {
    console.log("[analytics]", event, properties.leadId ?? "");
  }

  const result = await ingestGrowthEvent({
    event,
    properties,
    visitorId: typeof body.sessionId === "string" ? body.sessionId : null,
    sessionId: typeof body.sessionId === "string" ? body.sessionId : null,
    userAgent: request.headers.get("user-agent"),
    referrer: null,
    pagePath: null,
    headers: request.headers,
    occurredAt: typeof body.timestamp === "string" ? body.timestamp : undefined,
  });

  return NextResponse.json({ ok: true, inserted: result.inserted });
}
