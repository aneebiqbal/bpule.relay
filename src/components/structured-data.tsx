import { siteConfig } from "@/lib/site-config";

/**
 * JSON-LD structured data for Relay.
 * Implements Organization and SoftwareApplication schemas.
 */
export function RelayStructuredData() {
  const orgSchema = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: siteConfig.name,
    url: siteConfig.origin,
    logo: `${siteConfig.origin}/icon.svg`,
    description: siteConfig.description,
    sameAs: [siteConfig.github, siteConfig.linkedin],
  };

  const softwareSchema = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: siteConfig.name,
    url: siteConfig.origin,
    applicationCategory: "BusinessApplication",
    description: siteConfig.description,
    operatingSystem: "Web",
    featureList: [
      "Daily queue of prioritized next actions",
      "One inbox for conversations across channels",
      "Lead pipeline with evidence-backed fit scores",
      "Prospect research against a published rubric",
      "Job discovery, fit matching and proposal preparation",
      "Voice-calibrated outreach drafts with human review before sending",
      "Content creation with Studio",
      "Team ownership, workload and oversight",
    ],
    audience: {
      "@type": "BusinessAudience",
      audienceType:
        "Business development teams, agencies, founders, sales operations and client acquisition teams",
    },
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    },
  };

  const webSiteSchema = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: siteConfig.name,
    url: siteConfig.origin,
    description: siteConfig.description,
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(orgSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(softwareSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(webSiteSchema) }}
      />
    </>
  );
}
