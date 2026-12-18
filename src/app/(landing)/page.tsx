import { applySeoOverrides } from "@/lib/seo/overrides";
import type { Metadata } from "next";
import { RelayStructuredData } from "@/components/structured-data";
import { canonicalUrl, siteConfig } from "@/lib/site-config";
import { RelayLanding } from "@/components/landing/relay-landing";

const TITLE = `${siteConfig.name} — The operating system for business growth`;
const DESCRIPTION =
  "Relay connects your profiles, people, channels and opportunities in one system for business development teams, agencies and founders. AI prepares. People make the move.";

const baseMetadata: Metadata = {
  // Absolute: the root template would append the product name a second time.
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: canonicalUrl("/") },
  robots: { index: true, follow: true },
  openGraph: {
    type: "website",
    siteName: siteConfig.name,
    title: TITLE,
    description: DESCRIPTION,
    url: canonicalUrl("/"),
    images: [
      {
        url: canonicalUrl("/og"),
        width: siteConfig.ogImage.width,
        height: siteConfig.ogImage.height,
        alt: TITLE,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: [canonicalUrl("/og")],
  },
};

export async function generateMetadata(): Promise<Metadata> {
  return applySeoOverrides("/", baseMetadata);
}

export default function LandingPage() {
  return (
    <>
      <RelayStructuredData />
      <RelayLanding />
    </>
  );
}
