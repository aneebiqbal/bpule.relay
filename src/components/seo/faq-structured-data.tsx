import { JsonLd } from "./json-ld";

export interface FaqEntry {
  q: string;
  a: string;
}

/**
 * FAQPage structured data. The Q&A pairs are the same strings the page renders,
 * so the schema can never claim an answer the page does not show.
 */
export function FaqStructuredData({ faqs }: { faqs: FaqEntry[] }) {
  return (
    <JsonLd
      schema={{
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: faqs.map((item) => ({
          "@type": "Question",
          name: item.q,
          acceptedAnswer: { "@type": "Answer", text: item.a },
        })),
      }}
    />
  );
}
