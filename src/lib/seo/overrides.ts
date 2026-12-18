/**
 * Admin-editable SEO metadata.
 *
 * The database is the authority; the per-page `metadata` export stays the
 * default so a page renders even when the table is empty or unreachable. Reads
 * are cached briefly in-process so a public page does not query on every hit,
 * and an admin save is reflected within one cache window.
 */
import type { Metadata } from "next";
import { createServiceSupabase } from "@/lib/supabase/service";
import { canonicalUrl } from "@/lib/site-config";
import { GROWTH_ORGANIZATION_ID } from "@/lib/growth/org";

export interface SeoOverrides {
  title?: string;
  description?: string;
  canonicalPath?: string;
  ogTitle?: string;
  ogDescription?: string;
  ogImage?: string;
  robotsIndex?: boolean;
}

const TTL_MS = 60_000;
let cache: { at: number; values: Record<string, SeoOverrides> } | null = null;

async function loadAll(): Promise<Record<string, SeoOverrides>> {
  try {
    const client = createServiceSupabase();
    const { data, error } = await client
      .from("seo_page_metadata")
      .select(
        "page_path, title, description, canonical_path, og_title, og_description, og_image, robots_index",
      )
      .eq("organization_id", GROWTH_ORGANIZATION_ID);
    if (error) {
      console.error("[seo] override read failed:", error.message);
      return {};
    }
    const out: Record<string, SeoOverrides> = {};
    for (const row of data ?? []) {
      const entry: SeoOverrides = {};
      if (row.title) entry.title = row.title;
      if (row.description) entry.description = row.description;
      if (row.canonical_path) entry.canonicalPath = row.canonical_path;
      if (row.og_title) entry.ogTitle = row.og_title;
      if (row.og_description) entry.ogDescription = row.og_description;
      if (row.og_image) entry.ogImage = row.og_image;
      if (typeof row.robots_index === "boolean") entry.robotsIndex = row.robots_index;
      out[row.page_path] = entry;
    }
    return out;
  } catch (error) {
    console.error("[seo] override load error:", String(error));
    return {};
  }
}

export async function getSeoOverrides(path: string): Promise<SeoOverrides> {
  const now = Date.now();
  if (!cache || now - cache.at > TTL_MS) {
    cache = { at: now, values: await loadAll() };
  }
  return cache.values[path] ?? {};
}

/** Force the next read to hit the database (used after an admin save). */
export function clearSeoOverrideCache(): void {
  cache = null;
}

/**
 * Merge stored overrides onto a page's default metadata.
 *
 * Even with no stored overrides this normalizes three things the Next metadata
 * merge gets wrong for nested public pages: the canonical URL, the Open Graph
 * url/title/description, and the Twitter card. Without this, every docs and
 * legal page shares the homepage's OG tags.
 */
export async function applySeoOverrides(path: string, base: Metadata): Promise<Metadata> {
  const overrides = await getSeoOverrides(path);
  const merged: Metadata = { ...base };
  const baseTitle = typeof base.title === "string" ? base.title : undefined;
  const baseDescription = typeof base.description === "string" ? base.description : undefined;

  if (overrides.title !== undefined) merged.title = overrides.title;
  if (overrides.description !== undefined) merged.description = overrides.description;

  const canonical = overrides.canonicalPath !== undefined
    ? canonicalUrl(overrides.canonicalPath)
    : canonicalUrl(path);
  merged.alternates = {
    ...(base.alternates as Record<string, unknown> | undefined),
    canonical,
  };

  const baseOg = (base.openGraph ?? {}) as Record<string, unknown>;
  const og: Record<string, unknown> = {
    type: "website",
    ...baseOg,
    url: canonical,
    title: overrides.ogTitle ?? (typeof baseOg.title === "string" ? baseOg.title : baseTitle),
    description:
      overrides.ogDescription ??
      (typeof baseOg.description === "string" ? baseOg.description : baseDescription),
  };
  if (overrides.ogImage !== undefined) {
    og.images = [
      overrides.ogImage.startsWith("http")
        ? { url: overrides.ogImage }
        : { url: canonicalUrl(overrides.ogImage) },
    ];
  } else if (baseOg.images === undefined) {
    og.images = [{ url: canonicalUrl("/og"), width: 1200, height: 630, alt: baseTitle }];
  }
  merged.openGraph = og as Metadata["openGraph"];

  const baseTwitter = (base.twitter ?? {}) as Record<string, unknown>;
  merged.twitter = {
    card: "summary_large_image",
    ...baseTwitter,
    title: overrides.ogTitle ?? (typeof baseTwitter.title === "string" ? baseTwitter.title : baseTitle),
    description:
      overrides.ogDescription ??
      (typeof baseTwitter.description === "string" ? baseTwitter.description : baseDescription),
  };

  if (overrides.robotsIndex === false) {
    merged.robots = { index: false, follow: false };
  }

  return merged;
}
