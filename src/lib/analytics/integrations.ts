/**
 * Marketing integration configuration.
 *
 * Every integration is opt-in through the environment. Nothing is loaded and no
 * id is emitted unless the operator has configured it, so a default deploy has
 * zero third-party marketing calls.
 *
 *   NEXT_POSTHOG_KEY / NEXT_POSTHOG_HOST   product analytics (existing)
 *   NEXT_PUBLIC_GA4_MEASUREMENT_ID         Google Analytics 4 (G-XXXXXXX)
 *   NEXT_PUBLIC_GTM_CONTAINER_ID            Google Tag Manager (GTM-XXXXXXX)
 *   NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION    Search Console meta verification
 *   NEXT_PUBLIC_BING_SITE_VERIFICATION      Bing Webmaster meta verification
 */

export interface IntegrationStatus {
  posthog: { configured: boolean; host: string | null };
  ga4: { configured: boolean; measurementId: string | null };
  gtm: { configured: boolean; containerId: string | null };
  googleSearchConsole: { configured: boolean; token: string | null };
  bingWebmaster: { configured: boolean; token: string | null };
}

function clean(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function integrationStatus(env: NodeJS.ProcessEnv = process.env): IntegrationStatus {
  return {
    posthog: {
      configured: Boolean(clean(env.NEXT_POSTHOG_KEY)),
      host: clean(env.NEXT_POSTHOG_HOST) ?? "https://us.i.posthog.com",
    },
    ga4: {
      configured: Boolean(clean(env.NEXT_PUBLIC_GA4_MEASUREMENT_ID)),
      measurementId: clean(env.NEXT_PUBLIC_GA4_MEASUREMENT_ID),
    },
    gtm: {
      configured: Boolean(clean(env.NEXT_PUBLIC_GTM_CONTAINER_ID)),
      containerId: clean(env.NEXT_PUBLIC_GTM_CONTAINER_ID),
    },
    googleSearchConsole: {
      configured: Boolean(clean(env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION)),
      token: clean(env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION),
    },
    bingWebmaster: {
      configured: Boolean(clean(env.NEXT_PUBLIC_BING_SITE_VERIFICATION)),
      token: clean(env.NEXT_PUBLIC_BING_SITE_VERIFICATION),
    },
  };
}

/** Only load marketing scripts in production. */
export function shouldLoadMarketingScripts(): boolean {
  return process.env.NODE_ENV === "production";
}

const GTAG_SNIPPET = (measurementId: string) => `
window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', ${JSON.stringify(measurementId)}, { send_page_view: true });
`;

const GTM_SNIPPET = (containerId: string) => `
(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});
var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';
j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;
f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer',${JSON.stringify(containerId)});
`;

export interface IntegrationBlocks {
  metaTags: Array<{ name: string; content: string }>;
  /** External script srcs, loaded async. */
  externalScripts: string[];
  /** Inline script bodies. */
  inlineScripts: string[];
  noscriptHtml: string | null;
}

/** Build the script/meta blocks for the configured integrations. */
export function integrationBlocks(env: NodeJS.ProcessEnv = process.env): IntegrationBlocks {
  const status = integrationStatus(env);
  const metaTags: Array<{ name: string; content: string }> = [];
  const externalScripts: string[] = [];
  const inlineScripts: string[] = [];
  let noscriptHtml: string | null = null;

  if (status.googleSearchConsole.configured) {
    metaTags.push({
      name: "google-site-verification",
      content: status.googleSearchConsole.token as string,
    });
  }
  if (status.bingWebmaster.configured) {
    metaTags.push({ name: "msvalidate.01", content: status.bingWebmaster.token as string });
  }

  if (status.ga4.configured) {
    const id = status.ga4.measurementId as string;
    externalScripts.push(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`);
    inlineScripts.push(GTAG_SNIPPET(id));
  }
  if (status.gtm.configured) {
    const id = status.gtm.containerId as string;
    inlineScripts.push(GTM_SNIPPET(id));
    noscriptHtml = `<iframe src="https://www.googletagmanager.com/ns.html?id=${encodeURIComponent(id)}" height="0" width="0" style="display:none;visibility:hidden"></iframe>`;
  }

  return { metaTags, externalScripts, inlineScripts, noscriptHtml };
}
