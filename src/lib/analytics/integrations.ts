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

export interface IntegrationVerification {
  key: string;
  name: string;
  purpose: string;
  env: string[];
  configured: boolean;
  /** null when the service has no unauthenticated reachability check. */
  reachable: boolean | null;
  detail: string;
  setup: string[];
  lastCheckedAt: string;
}

function formatOk(value: string | null, pattern: RegExp): boolean {
  return Boolean(value && pattern.test(value));
}

async function ping(url: string, posthogKey?: string): Promise<{ ok: boolean; detail: string }> {
  try {
    const isDecide = url.includes("/decide");
    const response = await fetch(url, {
      method: isDecide ? "POST" : "GET",
      signal: AbortSignal.timeout(6_000),
      headers: {
        accept: "application/json, text/plain, */*",
        ...(isDecide
          ? { "content-type": "application/json", authorization: `Bearer ${posthogKey ?? ""}` }
          : {}),
      },
      ...(isDecide
        ? { body: JSON.stringify({ token: posthogKey ?? "", distinct_id: "growth-integration-check" }) }
        : {}),
    });
    return response.ok
      ? { ok: true, detail: `reachable (HTTP ${response.status})` }
      : { ok: false, detail: response.status === 401 ? "key rejected (HTTP 401)" : `HTTP ${response.status}` };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : "unreachable" };
  }
}

/**
 * Configuration plus a real connection check where the service allows one.
 *
 * V1 showed "Configured" whenever an env var existed, which could not tell a
 * working integration from a stale key or a wrong host. This separates
 * "configured" (value present) from "reachable" (the service answered), and
 * says "not configured" rather than implying a zero when nothing is set.
 */
export async function verifyIntegrations(
  env: NodeJS.ProcessEnv = process.env,
): Promise<IntegrationVerification[]> {
  const status = integrationStatus(env);
  const checked = new Date().toISOString();

  const posthogHost = status.posthog.host ?? "https://us.i.posthog.com";
  const posthogKey = clean(env.NEXT_POSTHOG_KEY);
  // `/decide` validates the key against the host it is sent to: a stale key or a
  // wrong region returns 401. That is the check that separates "configured" from
  // "actually connected". `/health` is the fallback for hosts that gate decide.
  let posthogHealth: { ok: boolean; detail: string } | null = null;
  if (status.posthog.configured && posthogKey) {
    const base = posthogHost.replace(/\/$/, "");
    const decide = await ping(`${base}/decide/?v=3`, posthogKey);
    posthogHealth = decide.ok ? decide : await ping(`${base}/health`);
  }

  return [
    {
      key: "posthog",
      name: "PostHog",
      purpose: "Product analytics and Web Vitals",
      env: ["NEXT_POSTHOG_KEY", "NEXT_POSTHOG_HOST"],
      configured: status.posthog.configured,
      reachable: posthogHealth ? posthogHealth.ok : null,
      detail: status.posthog.configured
        ? `${posthogHost} — ${posthogHealth?.detail ?? "check failed"}`
        : "Set NEXT_POSTHOG_KEY",
      setup: [
        "Create a PostHog project and copy the project API key.",
        "Set NEXT_POSTHOG_KEY and NEXT_POSTHOG_HOST (https://us.i.posthog.com or https://eu.i.posthog.com).",
        "Redeploy. Product analytics stay identified-only, autocapture off, DNT respected.",
      ],
      lastCheckedAt: checked,
    },
    {
      key: "ga4",
      name: "Google Analytics 4",
      purpose: "Visitors, traffic sources, campaign measurement",
      env: ["NEXT_PUBLIC_GA4_MEASUREMENT_ID"],
      configured: status.ga4.configured,
      reachable: null,
      detail: status.ga4.configured
        ? formatOk(status.ga4.measurementId, /^G-[A-Z0-9]{6,}$/i)
          ? (status.ga4.measurementId ?? "")
          : "The id is set but does not look like G-XXXXXXX."
        : "Set NEXT_PUBLIC_GA4_MEASUREMENT_ID",
      setup: [
        "In analytics.google.com create a web stream and copy the measurement id (G-XXXXXXX).",
        "Set NEXT_PUBLIC_GA4_MEASUREMENT_ID and redeploy. gtag.js loads in production only.",
        "Use the same id inside GTM if you also install GTM, to avoid double page views.",
      ],
      lastCheckedAt: checked,
    },
    {
      key: "gtm",
      name: "Google Tag Manager",
      purpose: "Tag management and marketing pixels",
      env: ["NEXT_PUBLIC_GTM_CONTAINER_ID"],
      configured: status.gtm.configured,
      reachable: null,
      detail: status.gtm.configured
        ? formatOk(status.gtm.containerId, /^GTM-[A-Z0-9]+$/i)
          ? (status.gtm.containerId ?? "")
          : "The id is set but does not look like GTM-XXXXXXX."
        : "Set NEXT_PUBLIC_GTM_CONTAINER_ID",
      setup: [
        "Create a container in tagmanager.google.com and copy the container id (GTM-XXXXXXX).",
        "Set NEXT_PUBLIC_GTM_CONTAINER_ID and redeploy.",
      ],
      lastCheckedAt: checked,
    },
    {
      key: "gsc",
      name: "Google Search Console",
      purpose: "Indexing, queries and sitemap submission",
      env: ["NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION"],
      configured: status.googleSearchConsole.configured,
      reachable: null,
      detail: status.googleSearchConsole.configured
        ? "Verification meta tag active"
        : "Set NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION",
      setup: [
        "Add the domain property in search.google.com and choose the HTML tag method.",
        "Copy the token, set NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION and redeploy.",
        "Submit https://relay.bpulse.dev/sitemap.xml from the Sitemaps page.",
      ],
      lastCheckedAt: checked,
    },
    {
      key: "bing",
      name: "Bing Webmaster Tools",
      purpose: "Indexing and query coverage",
      env: ["NEXT_PUBLIC_BING_SITE_VERIFICATION"],
      configured: status.bingWebmaster.configured,
      reachable: null,
      detail: status.bingWebmaster.configured
        ? "Verification meta tag active"
        : "Set NEXT_PUBLIC_BING_SITE_VERIFICATION",
      setup: [
        "Add the site in bing.com/webmasters, or import the property from Search Console.",
        "Copy the verification token, set NEXT_PUBLIC_BING_SITE_VERIFICATION and redeploy.",
      ],
      lastCheckedAt: checked,
    },
  ];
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
