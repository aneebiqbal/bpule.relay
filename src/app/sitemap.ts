import type { MetadataRoute } from "next";
import { siteConfig } from "@/lib/site-config";
import { isIndexablePage, PUBLIC_PAGES } from "@/lib/seo/public-pages";
import { getSeoOverrides } from "@/lib/seo/overrides";

/** SEO edits land within five minutes without a deploy. */
export const revalidate = 300;

/**
 * Production sitemap.
 *
 * Generated from the canonical public-page registry so it can never drift from
 * the robots rules or the SEO manager, and it drops any page whose stored
 * `robots_index` override is false. Auth screens, the authenticated app and
 * APIs are never listed.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const entries: MetadataRoute.Sitemap = [];

  for (const page of PUBLIC_PAGES) {
    // Read failure degrades to "indexable" so an SEO edit never removes the
    // whole sitemap; the noindex tag still applies on the page itself.
    const overrides = await getSeoOverrides(page.path);
    if (!isIndexablePage(page, overrides)) continue;
    entries.push({
      url: `${siteConfig.origin}${page.path}`,
      lastModified: now,
      changeFrequency: page.changeFrequency,
      priority: page.priority,
    });
  }

  return entries;
}
