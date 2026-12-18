import { describe, expect, it, vi } from "vitest";

// The override reader must never touch a real database during a unit test.
vi.mock("@/lib/supabase/service", () => ({
  createServiceSupabase: () => {
    throw new Error("database unavailable in tests");
  },
}));

import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { isIndexablePage, NOINDEX_PUBLIC_PATHS, PUBLIC_PAGES } from "@/lib/seo/public-pages";
import { applySeoOverrides } from "@/lib/seo/overrides";

describe("public page registry", () => {
  it("has no duplicate paths and every page has metadata", () => {
    const paths = PUBLIC_PAGES.map((page) => page.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const page of PUBLIC_PAGES) {
      expect(page.title.length).toBeGreaterThan(10);
      expect(page.description.length).toBeGreaterThan(20);
      expect(page.path.startsWith("/")).toBe(true);
    }
  });

  it("includes the docs index, all doc sections and the legal pages", () => {
    const paths = PUBLIC_PAGES.map((page) => page.path);
    for (const expected of [
      "/",
      "/pricing",
      "/docs",
      "/docs/faq",
      "/docs/getting-started",
      "/privacy",
      "/terms",
      "/security",
      "/trust",
      "/acceptable-use",
      "/ai-policy",
    ]) {
      expect(paths).toContain(expected);
    }
  });
});

describe("robots rules", () => {
  const rules = robots().rules;
  const disallow = Array.isArray(rules?.[0]?.disallow) ? rules[0].disallow : [];
  const list = disallow.map((entry: unknown) => String(entry));

  it("disallows every auth screen and the authenticated app", () => {
    for (const path of ["/login", "/signup", "/forgot-password", "/reset-password", "/verify-email"]) {
      expect(list).toContain(path);
    }
    for (const path of ["/dashboard", "/admin", "/content", "/leads", "/studio", "/inbox-fixture"]) {
      expect(list).toContain(path);
    }
  });

  it("never disallows an indexable public page", () => {
    for (const page of PUBLIC_PAGES) {
      expect(list).not.toContain(page.path);
    }
  });

  it("points at the production sitemap", () => {
    expect(robots().sitemap).toBe("https://relay.bpulse.dev/sitemap.xml");
  });
});

describe("sitemap", () => {
  it("lists exactly the indexable public pages", async () => {
    const entries = await sitemap();
    const urls = entries.map((entry) => entry.url);
    expect(urls).toHaveLength(PUBLIC_PAGES.length);
    for (const page of PUBLIC_PAGES) {
      expect(urls).toContain(`https://relay.bpulse.dev${page.path}`);
    }
  });

  it("never lists an auth screen or noindex page", async () => {
    const entries = await sitemap();
    const urls = entries.map((entry) => entry.url);
    for (const path of NOINDEX_PUBLIC_PATHS) {
      expect(urls).not.toContain(`https://relay.bpulse.dev${path}`);
    }
  });

  it("drops a page whose stored override is robots_index = false", () => {
    const page = PUBLIC_PAGES[0];
    expect(isIndexablePage(page, undefined)).toBe(true);
    expect(isIndexablePage(page, { robotsIndex: true })).toBe(true);
    expect(isIndexablePage(page, { robotsIndex: false })).toBe(false);
  });
});

describe("applySeoOverrides", () => {
  const base = {
    title: "Pricing | Relay",
    description: "Simple pricing.",
    alternates: { canonical: "https://relay.bpulse.dev/pricing" },
    robots: { index: true, follow: true },
  } as never;

  it("normalizes canonical, Open Graph and Twitter per page", async () => {
    const merged = await applySeoOverrides("/pricing", base);
    expect(merged.alternates).toMatchObject({ canonical: "https://relay.bpulse.dev/pricing" });
    expect(merged.openGraph).toMatchObject({
      url: "https://relay.bpulse.dev/pricing",
      title: "Pricing | Relay",
      description: "Simple pricing.",
    });
    const images = (merged.openGraph as { images?: unknown[] }).images;
    expect(Array.isArray(images)).toBe(true);
    expect(merged.twitter).toMatchObject({ card: "summary_large_image" });
  });
});
