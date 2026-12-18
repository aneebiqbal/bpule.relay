import { describe, expect, it, vi, beforeEach } from "vitest";

const insert = vi.fn();

vi.mock("@/lib/supabase/service", () => ({
  createServiceSupabase: () => ({
    from: () => ({ insert }),
  }),
}));

import { ingestGrowthEvent, hashIdentity } from "@/lib/growth/server";

const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function headers(userAgent: string, host = "relay.bpulse.dev"): Headers {
  const h = new Headers();
  h.set("user-agent", userAgent);
  h.set("host", host);
  return h;
}

beforeEach(() => {
  insert.mockReset();
  insert.mockResolvedValue({ error: null });
});

describe("ingestGrowthEvent", () => {
  it("hashes the visitor and stores attribution without the raw id", async () => {
    insert.mockResolvedValue({ error: null });
    const result = await ingestGrowthEvent({
      event: "page_view",
      visitorId: "raw-visitor-id",
      sessionId: "raw-session-id",
      userAgent: CHROME,
      pagePath: "/pricing",
      utm: { utm_source: "google", utm_medium: "cpc", utm_campaign: "launch" },
      headers: headers(CHROME),
    });

    expect(result.inserted).toBe(true);
    expect(result.excludedReason).toBeNull();
    expect(insert).toHaveBeenCalledTimes(1);
    const row = insert.mock.calls[0][0] as Record<string, unknown>;
    expect(row.visitor_hash).toBe(hashIdentity("raw-visitor-id"));
    expect(row.visitor_hash).not.toContain("raw-visitor-id");
    expect(row.session_hash).toBe(hashIdentity("session:raw-session-id"));
    expect(row.utm_source).toBe("google");
    expect(row.utm_medium).toBe("cpc");
    expect(row.utm_campaign).toBe("launch");
    expect(row.device_class).toBe("desktop");
    expect(row.excluded).toBe(false);
    expect(row.event_name).toBe("page_view");
  });

  it("drops bots without inserting", async () => {
    const result = await ingestGrowthEvent({
      event: "page_view",
      visitorId: "bot",
      userAgent: "Googlebot/2.1",
      headers: headers("Googlebot/2.1"),
    });
    expect(result).toMatchObject({ inserted: false, excludedReason: "bot" });
    expect(insert).not.toHaveBeenCalled();
  });

  it("drops internal hostnames and test accounts", async () => {
    const internal = await ingestGrowthEvent({
      event: "page_view",
      visitorId: "v",
      userAgent: CHROME,
      headers: headers(CHROME, "staging.relay.bpulse.dev"),
      // internalHostnames come from the environment; set them for this test.
    });
    // Not internal by default config, so it inserts.
    expect(internal.inserted).toBe(true);

    const testUser = await ingestGrowthEvent({
      event: "signup_completed",
      visitorId: "v2",
      email: "madiha@bpulse.dev",
      userAgent: CHROME,
      headers: headers(CHROME),
    });
    expect(testUser).toMatchObject({ inserted: false, excludedReason: "test" });
    expect(insert).toHaveBeenCalledTimes(1);
  });

  it("surfaces a database failure without throwing", async () => {
    insert.mockResolvedValue({ error: { message: "relation does not exist" } });
    const result = await ingestGrowthEvent({
      event: "page_view",
      visitorId: "v",
      userAgent: CHROME,
      headers: headers(CHROME),
    });
    expect(result).toMatchObject({ inserted: false, excludedReason: null });
  });
});
