"use client";

import { usePathname } from "next/navigation";
import { JsonLd } from "./json-ld";
import { siteConfig } from "@/lib/site-config";

/**
 * Docs breadcrumb schema. Derived from the live pathname, so it always matches
 * the page the crawler is on.
 */
export function DocsBreadcrumbStructuredData() {
  const pathname = usePathname();
  if (!pathname || pathname === "/docs") return null;

  const trail = pathname.replace(/^\/|\/$/g, "").split("/").filter(Boolean);
  const items = trail.map((part, index) => ({
    "@type": "ListItem",
    position: index + 1,
    name: titleCase(part),
    item: `${siteConfig.origin}/${trail.slice(0, index + 1).join("/")}`,
  }));

  return (
    <JsonLd
      schema={{
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: items,
      }}
    />
  );
}

function titleCase(part: string): string {
  return part
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}
