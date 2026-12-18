import type { MetadataRoute } from "next";
import { siteConfig } from "@/lib/site-config";

/**
 * Production robots rules.
 *
 * Two goals:
 *   1. Keep every private operational surface out of the index.
 *   2. Spend crawl budget only on genuinely public pages.
 *
 * The authenticated app is noindex at the layout level as well, but a
 * disallow here stops crawlers from walking thousands of app routes at all.
 */
const DISALLOW = [
  // Auth screens — never indexable, never worth crawling.
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/auth/",
  "/onboarding",

  // The entire authenticated application.
  "/dashboard",
  "/home",
  "/tasks",
  "/training",
  "/performance",
  "/notifications",
  "/settings",
  "/chats",
  "/leads",
  "/accounts",
  "/opportunities",
  "/prospect",
  "/upwork",
  "/revenue",
  "/jobs",
  "/team",
  "/content",
  "/studio",
  "/reports",
  "/workspace",
  "/profile-intelligence",
  "/archive",
  "/qa-v4",
  "/inbox-fixture",
  "/missions",
  "/admin",
  "/growth",
  // Studio draft editor lives outside the (app) group but is still private.
  "/studio",

  // APIs and internal fixtures.
  "/api/",
  "/og",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: DISALLOW }],
    sitemap: `${siteConfig.origin}/sitemap.xml`,
    host: siteConfig.origin,
  };
}
