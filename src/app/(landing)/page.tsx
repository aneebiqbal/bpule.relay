import { applySeoOverrides } from "@/lib/seo/overrides";
import type { Metadata } from "next";
import { RelayStructuredData } from "@/components/structured-data";
import { canonicalUrl, siteConfig } from "@/lib/site-config";
import { ConvergenceLanding } from "@/components/landing/convergence-landing";

const baseMetadata: Metadata = {
  title: `${siteConfig.name} — Know what to do next`,
  description:
    "Your leads, conversations, opportunities and team activity are already telling you what matters. Relay connects the context and turns it into the next useful action.",
  alternates: { canonical: canonicalUrl("/") },
  robots: { index: true, follow: true },
  openGraph: {
    title: `${siteConfig.name} — Know what to do next`,
    description:
      "Your leads, conversations, opportunities and team activity are already telling you what matters. Relay connects the context and turns it into the next useful action.",
    url: canonicalUrl("/"),
    images: [
      {
        url: canonicalUrl("/og"),
        width: siteConfig.ogImage.width,
        height: siteConfig.ogImage.height,
        alt: `${siteConfig.name} — Know what to do next`,
      },
    ],
  },
  twitter: {
    title: `${siteConfig.name} — Know what to do next`,
    description:
      "Your leads, conversations, opportunities and team activity are already telling you what matters. Relay connects the context and turns it into the next useful action.",
    images: [canonicalUrl("/og")],
  },
};

export async function generateMetadata(): Promise<Metadata> {
  return applySeoOverrides("/", baseMetadata)
}


export default function LandingPage() {
  return (
    <>
      <RelayStructuredData />
      <ConvergenceLanding />
    </>
  );
}
