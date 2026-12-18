import { describe, expect, it } from "vitest";
import {
  MARKETING_TABLES,
  sanitizeMarketingRow,
} from "@/lib/growth/marketing";

describe("marketing records", () => {
  it("exposes exactly the four marketing tables", () => {
    expect(MARKETING_TABLES).toEqual([
      "marketing_keywords",
      "marketing_experiments",
      "marketing_observations",
      "marketing_calendar",
    ]);
  });

  it("keeps known fields, trims them and caps length", () => {
    const row = sanitizeMarketingRow("marketing_keywords", {
      keyword: "  relay crm  ",
      priority: "high",
      notes: "x".repeat(900),
      unknown: "dropped",
    });
    expect(row.keyword).toBe("relay crm");
    expect(row.priority).toBe("high");
    expect(row.notes).toHaveLength(500);
    expect(row.unknown).toBeUndefined();
  });

  it("parses real dates and drops malformed ones", () => {
    const row = sanitizeMarketingRow("marketing_experiments", {
      title: "Pricing H1",
      start_date: "2026-12-01",
      end_date: "not-a-date",
    });
    expect(row.start_date).toBe("2026-12-01");
    expect(row.end_date).toBeUndefined();
  });

  it("keeps the cited boolean and never stores free-form metrics", () => {
    const row = sanitizeMarketingRow("marketing_observations", {
      query: "best mythology app",
      platform: "google",
      cited: true,
      impressions: 5000,
    });
    expect(row.cited).toBe(true);
    expect(row.impressions).toBeUndefined();
  });
});
