import { integrationBlocks, shouldLoadMarketingScripts } from "@/lib/analytics/integrations";

/**
 * Renders the configured marketing integrations. Server component, so the tags
 * land in the server HTML crawlers read. Returns nothing unless an integration
 * is configured and the environment is production.
 */
export function IntegrationScripts() {
  if (!shouldLoadMarketingScripts()) return null;
  const { metaTags, externalScripts, inlineScripts, noscriptHtml } = integrationBlocks();
  if (metaTags.length === 0 && externalScripts.length === 0 && inlineScripts.length === 0) {
    return null;
  }

  return (
    <>
      {metaTags.map((tag) => (
        <meta key={tag.name} name={tag.name} content={tag.content} />
      ))}
      {externalScripts.map((src) => (
        <script key={src} async src={src} />
      ))}
      {inlineScripts.map((body, index) => (
        <script
          key={index}
          dangerouslySetInnerHTML={{ __html: body }}
        />
      ))}
      {noscriptHtml && (
        <noscript dangerouslySetInnerHTML={{ __html: noscriptHtml }} />
      )}
    </>
  );
}
