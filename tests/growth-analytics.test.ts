import { describe, expect, it } from "vitest";
import {
  deviceClassFromUserAgent,
  isBotUserAgent,
  isInternalIp,
  normalizeUtm,
  resolveExclusion,
  sourceLabel,
} from "@/lib/growth/filter";
import {
  compareMetrics,
  growthMetricsToCsv,
  growthReportMarkdown,
  summarizeGrowth,
  type GrowthEventRow,
} from "@/lib/growth/metrics";
import { GrowthEvents, isGrowthEvent, toGrowthEventName } from "@/lib/growth/events";

const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function row(overrides: Partial<GrowthEventRow>): GrowthEventRow {
  return {
    event_name: GrowthEvents.PAGE_VIEW,
    occurred_at: "2026-12-01T10:00:00.000Z",
    visitor_hash: "v1",
    session_hash: "s1",
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    referrer_host: null,
    page_path: "/",
    landing_path: "/",
    device_class: "desktop",
    metadata: {},
    ...overrides,
  };
}

describe("growth traffic exclusion", () => {
  it("treats known crawlers and empty agents as bots", () => {
    expect(isBotUserAgent("Mozilla/5.0 (compatible; Googlebot/2.1)")).toBe(true);
    expect(isBotUserAgent("curl/8.0")).toBe(true);
    expect(isBotUserAgent("")).toBe(true);
    expect(isBotUserAgent(null)).toBe(true);
    expect(isBotUserAgent(CHROME)).toBe(false);
  });

  it("classifies devices from the user agent", () => {
    expect(deviceClassFromUserAgent(CHROME)).toBe("desktop");
    expect(deviceClassFromUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)")).toBe("mobile");
    expect(deviceClassFromUserAgent("Mozilla/5.0 (iPad; CPU OS 17_0)")).toBe("tablet");
  });

  it("matches internal IPv4 ranges", () => {
    expect(isInternalIp("10.1.2.3", ["10.0.0.0/8"])).toBe(true);
    expect(isInternalIp("192.168.1.5", ["192.168.0.0/16"])).toBe(true);
    expect(isInternalIp("8.8.8.8", ["10.0.0.0/8"])).toBe(false);
    expect(isInternalIp(null, ["10.0.0.0/8"])).toBe(false);
    expect(isInternalIp("not-an-ip", ["10.0.0.0/8"])).toBe(false);
  });

  it("resolves bot, internal and test exclusions", () => {
    expect(resolveExclusion({ userAgent: CHROME })).toBeNull();
    expect(resolveExclusion({ userAgent: "Googlebot" })).toBe("bot");
    expect(
      resolveExclusion({ userAgent: CHROME, hostname: "staging.relay.bpulse.dev", internalHostnames: ["staging.relay.bpulse.dev"] }),
    ).toBe("internal");
    expect(resolveExclusion({ userAgent: CHROME, ip: "10.0.0.9", internalIps: ["10.0.0.0/8"] })).toBe("internal");
    expect(
      resolveExclusion({ userAgent: CHROME, email: "madiha@bpulse.dev", testEmailDomains: ["bpulse.dev"] }),
    ).toBe("test");
    expect(resolveExclusion({ userAgent: CHROME, isTest: true })).toBe("test");
  });

  it("normalizes UTM values", () => {
    const utm = normalizeUtm({
      utm_source: "  Google ",
      utm_medium: "CPC",
      utm_campaign: "launch-2026",
      utm_content: 42,
    });
    expect(utm.utm_source).toBe("google");
    expect(utm.utm_medium).toBe("cpc");
    expect(utm.utm_campaign).toBe("launch-2026");
    expect(utm.utm_content).toBeUndefined();
    expect(sourceLabel(utm)).toBe("google / cpc");
    expect(sourceLabel({})).toBe("(direct) / (none)");
  });
});

describe("growth event taxonomy", () => {
  it("maps product telemetry names into the growth vocabulary", () => {
    expect(toGrowthEventName("home_opened")).toBe(GrowthEvents.HOME_OPENED);
    expect(toGrowthEventName("prospect_analysis_completed")).toBe(GrowthEvents.PROSPECT_ANALYSIS_COMPLETED);
    expect(toGrowthEventName("lead_saved")).toBe(GrowthEvents.LEAD_SAVED);
    expect(isGrowthEvent(GrowthEvents.SIGNUP_COMPLETED)).toBe(true);
    expect(isGrowthEvent("not_an_event")).toBe(false);
  });
});

describe("summarizeGrowth", () => {
  const range = { from: "2026-12-01", to: "2026-12-07" };

  const google = { utm_source: "google", utm_medium: "cpc", utm_campaign: "launch" };
  const rows: GrowthEventRow[] = [
    row({ visitor_hash: "v1", session_hash: "s1", ...google }),
    row({ visitor_hash: "v1", session_hash: "s1", ...google, event_name: GrowthEvents.SIGNUP_COMPLETED, occurred_at: "2026-12-01T11:00:00.000Z" }),
    row({ visitor_hash: "v1", session_hash: "s1", ...google, event_name: GrowthEvents.ACTIVATION_COMPLETED, occurred_at: "2026-12-02T09:00:00.000Z" }),
    row({ visitor_hash: "v2", session_hash: "s2", utm_source: "linkedin", utm_medium: "social" }),
    row({ visitor_hash: "v3", session_hash: "s3", event_name: GrowthEvents.PAGE_VIEW, occurred_at: "2026-12-08T09:00:00.000Z" }),
  ];

  it("counts visitors, sessions, conversions and activations", () => {
    const metrics = summarizeGrowth(rows, range);
    expect(metrics.visitors).toBe(2);
    expect(metrics.sessions).toBe(2);
    expect(metrics.signups).toBe(1);
    expect(metrics.activations).toBe(1);
    expect(metrics.conversionRate).toBe(50);
    expect(metrics.activationRate).toBe(50);
  });

  it("groups sources and campaigns", () => {
    const metrics = summarizeGrowth(rows, range);
    expect(metrics.bySource).toHaveLength(2);
    expect(metrics.bySource[0]).toMatchObject({ source: "google / cpc", visitors: 1, signups: 1 });
    expect(metrics.byCampaign[0]).toMatchObject({ campaign: "launch", visitors: 1 });
  });

  it("ignores events outside the range", () => {
    const metrics = summarizeGrowth(rows, range);
    expect(metrics.byDay.every((day) => day.date <= "2026-12-07")).toBe(true);
  });

  it("counts distinct visitors and sessions per day", () => {
    const metrics = summarizeGrowth(rows, range);
    const dec1 = metrics.byDay.find((day) => day.date === "2026-12-01");
    expect(dec1).toMatchObject({ visitors: 2, sessions: 2, pageviews: 2, signups: 1 });
    const dec2 = metrics.byDay.find((day) => day.date === "2026-12-02");
    expect(dec2).toMatchObject({ visitors: 1, sessions: 1, activations: 1 });
  });

  it("computes week-1 retention", () => {
    const metrics = summarizeGrowth(rows, range);
    const cohort = metrics.retention.find((entry) => entry.cohort.startsWith("2026-W"));
    expect(cohort).toBeDefined();
    expect(cohort?.visitors).toBe(2);
    expect(cohort?.returning).toBe(1);
  });

  it("exports CSV and Markdown without fabricating", () => {
    const metrics = summarizeGrowth(rows, range);
    const csv = growthMetricsToCsv(metrics);
    expect(csv.split("\n")[0]).toBe("section,date,key,visitors,sessions,pageviews,signups,activations");
    expect(csv).toContain("google / cpc");
    expect(csv).toContain("launch");
    const markdown = growthReportMarkdown(metrics);
    expect(markdown).toContain("Visitors: 2");
    expect(markdown).toContain("Excludes bots, internal traffic and test accounts.");
  });
});

describe("compareMetrics", () => {
  it("computes deltas against the previous period", () => {
    const current = summarizeGrowth(
      [row({ visitor_hash: "v1" }), row({ visitor_hash: "v2" })],
      { from: "2026-12-01", to: "2026-12-07" },
    );
    const previous = summarizeGrowth(
      [row({ visitor_hash: "v1", occurred_at: "2026-11-25T10:00:00.000Z" })],
      { from: "2026-11-24", to: "2026-11-30" },
    );
    const comparison = compareMetrics(current, previous);
    expect(comparison.visitors.delta).toBe(1);
    expect(comparison.visitors.deltaPercent).toBe(100);
    expect(comparison.signups.deltaPercent).toBe(0);
  });
});
