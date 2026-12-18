import type { Metadata } from "next";
import type { ReactNode } from "react";
import { MarketingNav } from "@/components/marketing/marketing-nav";
import { MarketingFooter } from "@/components/marketing/marketing-footer";

/**
 * Safety net: anything public that does not explicitly opt into indexing is
 * noindex. Indexable marketing and docs pages set `robots: { index: true }`
 * themselves; auth screens inherit this and stay out of the index.
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * Public pages are static by default. A short revalidate window means an SEO
 * metadata edit shows up within five minutes without a deploy.
 */
export const revalidate = 300;

export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className="public-canvas flex min-h-dvh flex-col bg-bone">
      <MarketingNav />
      <main className="flex-1">{children}</main>
      <MarketingFooter />
    </div>
  );
}
