import { DashHeader, Panel, Pill } from "@/components/dashboard/kit";
import { requireGrowthAccess } from "@/lib/auth/growth";
import { integrationStatus } from "@/lib/analytics/integrations";

export const dynamic = "force-dynamic";

export default async function AdminIntegrationsPage() {
  await requireGrowthAccess();
  const status = integrationStatus();

  const rows = [
    {
      key: "posthog",
      name: "PostHog",
      purpose: "Product analytics and Web Vitals",
      configured: status.posthog.configured,
      detail: status.posthog.configured ? status.posthog.host : "Set NEXT_POSTHOG_KEY",
      env: "NEXT_POSTHOG_KEY",
    },
    {
      key: "ga4",
      name: "Google Analytics 4",
      purpose: "Visitors, traffic sources, campaign measurement",
      configured: status.ga4.configured,
      detail: status.ga4.configured ? status.ga4.measurementId : "Set NEXT_PUBLIC_GA4_MEASUREMENT_ID",
      env: "NEXT_PUBLIC_GA4_MEASUREMENT_ID",
    },
    {
      key: "gtm",
      name: "Google Tag Manager",
      purpose: "Tag management and marketing pixels",
      configured: status.gtm.configured,
      detail: status.gtm.configured ? status.gtm.containerId : "Set NEXT_PUBLIC_GTM_CONTAINER_ID",
      env: "NEXT_PUBLIC_GTM_CONTAINER_ID",
    },
    {
      key: "gsc",
      name: "Google Search Console",
      purpose: "Indexing, queries and sitemap submission",
      configured: status.googleSearchConsole.configured,
      detail: status.googleSearchConsole.configured ? "Verification meta tag active" : "Set NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION",
      env: "NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION",
    },
    {
      key: "bing",
      name: "Bing Webmaster Tools",
      purpose: "Indexing and query coverage",
      configured: status.bingWebmaster.configured,
      detail: status.bingWebmaster.configured ? "Verification meta tag active" : "Set NEXT_PUBLIC_BING_SITE_VERIFICATION",
      env: "NEXT_PUBLIC_BING_SITE_VERIFICATION",
    },
  ];

  return (
    <div className="space-y-6 pb-10">
      <DashHeader
        eyebrow="Growth"
        title="Marketing integrations"
        subtitle="Every integration is opt-in. Configure an environment variable and redeploy; the Growth Dashboard keeps using the first-party events either way."
      />

      <Panel title="Status" subtitle="Read from the server environment. No secret values are displayed.">
        <div className="divide-y divide-line/60">
          {rows.map((row) => (
            <div key={row.key} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-ink">{row.name}</p>
                <p className="text-[12px] text-graphite">{row.purpose}</p>
                <p className="mt-1 font-mono text-[11px] text-stone">{row.env}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="text-[11px] text-stone">{row.detail}</span>
                <Pill tone={row.configured ? "success" : "neutral"}>
                  {row.configured ? "Configured" : "Not configured"}
                </Pill>
              </div>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Setup notes" subtitle="What to do once an account exists">
        <ul className="space-y-3 text-[13px] leading-relaxed text-graphite">
          <li className="flex gap-2">
            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-orange" />
            <span>
              <strong className="text-ink">Google Analytics 4:</strong> create a web data stream, set the
              measurement id, and add the same id in Google Tag Manager if you use GTM. First-party Relay
              events remain the source of truth for the Growth Dashboard.
            </span>
          </li>
          <li className="flex gap-2">
            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-orange" />
            <span>
              <strong className="text-ink">Google Search Console:</strong> verify ownership with the HTML
              tag method, then submit <code className="font-mono text-[12px]">/sitemap.xml</code>. The
              existing <code className="font-mono text-[12px]">googlea844e1e380c15c0b.html</code> file
              covers the domain-verified property.
            </span>
          </li>
          <li className="flex gap-2">
            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-orange" />
            <span>
              <strong className="text-ink">Bing Webmaster Tools:</strong> import from Search Console or
              verify with the meta tag. Bing reads the same sitemap.
            </span>
          </li>
          <li className="flex gap-2">
            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-orange" />
            <span>
              <strong className="text-ink">Privacy:</strong> GA4 and GTM load only in production. PostHog
              stays identified-only with autocapture off. No message bodies or personal data are sent.
            </span>
          </li>
        </ul>
      </Panel>
    </div>
  );
}
