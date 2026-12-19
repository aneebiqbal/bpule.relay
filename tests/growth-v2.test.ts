import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { growthConfigStatus } from "@/lib/growth/server";
import { sanitizeOpportunity } from "@/lib/growth/opportunities";
import { toStringArray } from "@/lib/growth/products";
import { buildRetentionReport } from "@/lib/growth/retention";
import type { DbClient } from "@/lib/db/types";

describe("growthConfigStatus", () => {
  const original = { ...process.env };

  beforeEach(() => {
    process.env = { ...original };
    delete process.env.RELAY_GROWTH_HASH_SECRET;
    delete process.env.RELAY_INTERNAL_IPS;
    delete process.env.RELAY_ANALYTICS_EXCLUDE_HOSTNAMES;
  });

  afterEach(() => {
    process.env = original;
  });

  it("reports a missing production secret", () => {
    process.env.NODE_ENV = "production";
    expect(growthConfigStatus().hashSecret).toBe("missing");
  });

  it("reports a configured production secret", () => {
    process.env.NODE_ENV = "production";
    process.env.RELAY_GROWTH_HASH_SECRET = "a-real-secret";
    expect(growthConfigStatus().hashSecret).toBe("configured");
  });

  it("keeps a development salt outside production", () => {
    process.env.NODE_ENV = "development";
    expect(growthConfigStatus().hashSecret).toBe("development");
  });

  it("surfaces whether internal exclusions are armed", () => {
    process.env.NODE_ENV = "development";
    process.env.RELAY_INTERNAL_IPS = "10.0.0.0/8";
    const status = growthConfigStatus();
    expect(status.internalIps).toBe(true);
    expect(status.internalHostnames).toBe(false);
  });
});

describe("sanitizeOpportunity", () => {
  it("keeps a valid opportunity and drops unknown kinds", () => {
    const input = sanitizeOpportunity({
      kind: "keyword",
      title: "Target a founder intent keyword",
      summary: "A commercial term the docs do not cover.",
      evidence: [{ source: "Product site", detail: "Pricing page", url: "https://relay.bpulse.dev/pricing" }],
      effort: "medium",
      priority: "high",
      confidence: "medium",
      execution_steps: ["Draft the page", "Add the meta title"],
      source_url: "https://relay.bpulse.dev/pricing",
    });
    expect(input).toMatchObject({
      kind: "keyword",
      effort: "medium",
      priority: "high",
      confidence: "medium",
    });
    expect(input?.evidence).toHaveLength(1);
    expect(sanitizeOpportunity({ kind: "nonsense", title: "x" })).toBeNull();
    expect(sanitizeOpportunity({ kind: "seo", title: "   " })).toBeNull();
  });

  it("caps evidence and steps", () => {
    const input = sanitizeOpportunity({
      kind: "seo",
      title: "x",
      evidence: Array.from({ length: 30 }, (_, i) => ({ source: `s${i}`, detail: "d" })),
      execution_steps: Array.from({ length: 30 }, (_, i) => `step ${i}`),
    });
    expect(input?.evidence.length).toBe(20);
    expect(input?.execution_steps.length).toBe(20);
  });
});

describe("toStringArray", () => {
  it("accepts arrays, newline lists and comma lists", () => {
    expect(toStringArray(["a", " b ", ""])).toEqual(["a", "b"]);
    expect(toStringArray("a\nb,c")).toEqual(["a", "b", "c"]);
    expect(toStringArray(undefined)).toEqual([]);
  });
});

describe("buildRetentionReport", () => {
  function client(rows: Array<{ visitor_hash: string; occurred_at: string }>): DbClient {
    const builder: Record<string, unknown> = {
      eq: () => builder,
      gte: () => builder,
      order: () => builder,
      limit: () => builder,
    };
    builder.then = (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null });
    return { from: () => ({ select: () => builder }) } as unknown as DbClient;
  }

  const now = new Date("2026-12-19T12:00:00Z");

  it("cohorts by real first appearance and counts a later return within 7 days", async () => {
    const rows = [
      { visitor_hash: "v1", occurred_at: "2026-12-01T10:00:00Z" },
      { visitor_hash: "v1", occurred_at: "2026-12-03T10:00:00Z" },
      { visitor_hash: "v2", occurred_at: "2026-12-01T11:00:00Z" },
    ];
    const report = await buildRetentionReport(client(rows), "relay", { now, weeks: 6 });
    expect(report).toHaveLength(1);
    const cohort = report[0];
    expect(cohort.cohort).toBe("2026-W49");
    expect(cohort.visitors).toBe(2);
    expect(cohort.returning).toBe(1);
    expect(cohort.matured).toBe(true);
  });

  it("marks a cohort that has not had a full window as immature", async () => {
    const rows = [{ visitor_hash: "v1", occurred_at: "2026-12-18T10:00:00Z" }];
    const report = await buildRetentionReport(client(rows), "relay", { now, weeks: 6 });
    expect(report[0].matured).toBe(false);
    expect(report[0].rate).toBe(0);
  });
});
