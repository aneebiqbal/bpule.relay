/**
 * Renders one JSON-LD block. Schemas are plain objects built from real page
 * content, never fabricated reviews, ratings or counts.
 */
export function JsonLd({ schema }: { schema: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
    />
  );
}
