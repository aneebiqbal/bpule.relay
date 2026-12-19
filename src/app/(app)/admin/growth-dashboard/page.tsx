import Link from "next/link";
import { DashHeader, Panel, StatTile, EmptyNote, Segmented, Pill } from "@/components/dashboard/kit";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { requireGrowthAccess } from "@/lib/auth/growth";
import { createScoutStore } from "@/lib/store";
import {
  getGrowthFreshness,
  growthConfigStatus,
  listGrowthEventRows,
  type GrowthConfigStatus,
} from "@/lib/growth/server";
import { getBaselineSnapshot } from "@/lib/growth/snapshot";
import { buildRetentionReport } from "@/lib/growth/retention";
import { getGrowthProduct, listGrowthProducts } from "@/lib/growth/products";
import {
  compareMetrics,
  summarizeGrowth,
  type GrowthMetrics,
  type MetricComparison,
} from "@/lib/growth/metrics";
import { ProductSwitcher } from "@/components/admin/product-switcher";
import { GrowthTrendChart } from "@/components/admin/growth-chart";

export const dynamic = "force-dynamic";

function dateString(daysAgo: number): string {
  return new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
}

function parseRange(raw: string | string[] | undefined): 7 | 30 | 90 {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  return n === 7 || n === 90 ? n : 30;
}

function signed(value: number): string {
  return value >= 0 ? `+${value}` : String(value);
}

function deltaPill(delta: number, percent: number | null): string {
  if (percent === null) return signed(delta);
  return `${signed(delta)} (${signed(percent)}%)`;
}

export default async function GrowthDashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireGrowthAccess();
  const params = await searchParams;
  const rangeDays = parseRange(params.range);
  const requestedProduct = typeof params.product === "string" ? params.product : "relay";
  const compare =
    params.compare === "baseline" ? "baseline" : params.compare === "none" ? "none" : "previous";

  const from = typeof params.from === "string" ? params.from : dateString(rangeDays - 1);
  const to = typeof params.to === "string" ? params.to : dateString(0);

  const store = await createScoutStore();
  const client = store.getSupabaseClient();
  const products = await listGrowthProducts(client);
  const product = await getGrowthProduct(client, requestedProduct);

  const baseline = compare === "baseline" ? await getBaselineSnapshot(client, from, product?.product_key) : null;

  const [currentRows, previousRows, freshness, retention] = await Promise.all([
    listGrowthEventRows(client, { from, to, productKey: product?.product_key }),
    compare === "previous"
      ? listGrowthEventRows(client, {
          from: dateString(rangeDays * 2 - 1),
          to: dateString(rangeDays),
          productKey: product?.product_key,
        })
      : Promise.resolve([]),
    getGrowthFreshness(client, product?.product_key),
    buildRetentionReport(client, product?.product_key, { weeks: 8 }),
  ]);

  const metrics: GrowthMetrics = summarizeGrowth(currentRows, { from, to });
  const comparison: MetricComparison | undefined =
    compare === "previous"
      ? compareMetrics(
          metrics,
          summarizeGrowth(previousRows, {
            from: dateString(rangeDays * 2 - 1),
            to: dateString(rangeDays),
          }),
        )
      : compare === "baseline"
        ? compareMetrics(metrics, baseline?.metrics ?? summarizeGrowth([], { from, to }))
        : undefined;

  // Product comparison uses the same range, so every number is computed the same way.
  const comparisonRows = await Promise.all(
    products.map(async (item) => {
      const rows = await listGrowthEventRows(client, { from, to, productKey: item.product_key });
      const summary = summarizeGrowth(rows, { from, to });
      return { product: item, metrics: summary };
    }),
  );

  const config: GrowthConfigStatus = growthConfigStatus();
  const exportQuery = `from=${from}&to=${to}&range=${rangeDays}&product=${product?.product_key ?? "relay"}`;

  return (
    <div className="space-y-6 pb-10">
      <DashHeader
        eyebrow="Growth"
        title="Organic growth & marketing analytics"
        subtitle="First-party, privacy-safe acquisition, conversion, activation, retention and revenue. Bots, internal traffic and test accounts are excluded."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ProductSwitcher
              products={products.map((item) => ({
                product_key: item.product_key,
                name: item.name,
                tagline: item.tagline,
                status: item.status,
              }))}
              value={product?.product_key ?? "relay"}
            />
            <Link
              href={`/api/growth/report?${exportQuery}&format=csv`}
              className="rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:border-ink/20"
            >
              Export CSV
            </Link>
            <Link
              href={`/api/admin/marketing/report?range=${rangeDays}&product=${product?.product_key ?? "relay"}`}
              className="rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:border-ink/20"
            >
              Portfolio report
            </Link>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label="Date range"
          value={String(rangeDays)}
          hrefFor={(value) =>
            `/admin/growth-dashboard?range=${value}${compare === "none" ? "&compare=none" : ""}&product=${product?.product_key ?? "relay"}`
          }
          options={[
            { value: "7", label: "7 days" },
            { value: "30", label: "30 days" },
            { value: "90", label: "90 days" },
          ]}
        />
        <Segmented
          label="Comparison"
          value={compare}
          hrefFor={(value) =>
            `/admin/growth-dashboard?range=${rangeDays}&compare=${value}&product=${product?.product_key ?? "relay"}`
          }
          options={[
            { value: "previous", label: "vs previous" },
            { value: "baseline", label: "vs baseline" },
            { value: "none", label: "No comparison" },
          ]}
        />
        <Pill tone="neutral">{metrics.from} → {metrics.to}</Pill>
        {compare === "baseline" && (
          <Pill tone={baseline ? "cobalt" : "warning"}>
            {baseline ? `Baseline ${baseline.snapshot_date}` : "No baseline snapshot yet"}
          </Pill>
        )}
      </div>

      <Panel
        title="Data freshness"
        subtitle="Distinguishes a real zero from a collector that has not received anything."
      >
        {freshness.lastReceivedAt ? (
          <p className="text-[13px] text-graphite">
            Last included event received{" "}
            <span className="font-medium text-ink">
              {new Date(freshness.lastReceivedAt).toISOString().replace("T", " ").slice(0, 19)} UTC
            </span>
            . Bots, internal traffic and test accounts are excluded at ingestion.
          </p>
        ) : (
          <p className="text-[13px] text-graphite">
            <span className="font-medium text-ink">No growth events have been recorded yet.</span>{" "}
            This isn&apos;t proof of zero visitors — it means the collector has not received any
            included traffic. Confirm the app is deployed and sending events before reading a zero.
          </p>
        )}
      </Panel>

      {config.hashSecret === "missing" && (
        <Panel title="Hashing secret missing" subtitle="Production ingestion is failing closed.">
          <p className="text-[13px] text-graphite">
            Set <code className="font-mono text-[12px]">RELAY_GROWTH_HASH_SECRET</code> and redeploy. Events are
            being refused rather than hashed with a development salt.
          </p>
        </Panel>
      )}
      {!config.internalIps && !config.internalHostnames && (
        <Panel title="Internal traffic is not excluded" subtitle="Configure internal ranges to keep office visits out.">
          <p className="text-[13px] text-graphite">
            Set <code className="font-mono text-[12px]">RELAY_INTERNAL_IPS</code> and{" "}
            <code className="font-mono text-[12px]">RELAY_ANALYTICS_EXCLUDE_HOSTNAMES</code>. Product usage by the
            internal organization is already excluded via the test flag.
          </p>
        </Panel>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatTile
          label="Visitors"
          value={metrics.visitors}
          sub={comparison ? deltaPill(comparison.visitors.delta, comparison.visitors.deltaPercent) : `${metrics.sessions} sessions`}
        />
        <StatTile
          label="Signups"
          value={metrics.signups}
          sub={comparison ? deltaPill(comparison.signups.delta, comparison.signups.deltaPercent) : `${metrics.conversionRate ?? "n/a"}% of visitors`}
        />
        <StatTile
          label="Activations"
          value={metrics.activations}
          sub={comparison ? deltaPill(comparison.activations.delta, comparison.activations.deltaPercent) : `${metrics.activationRate ?? "n/a"}% of visitors`}
        />
        <StatTile
          label="Revenue events"
          value={metrics.revenueEvents}
          sub={comparison ? deltaPill(comparison.revenueEvents.delta, comparison.revenueEvents.deltaPercent) : "subscriptions"}
        />
        <StatTile
          label="Page views"
          value={metrics.pageviews}
          sub={`${metrics.byEvent.length} event types`}
        />
      </div>

      {metrics.unverifiedConversions > 0 && (
        <Panel title="Conversion verification" subtitle="Events refused because they were not tied to a real account.">
          <p className="text-[13px] text-graphite">
            {metrics.unverifiedConversions} conversion/revenue event(s) in this range were not counted. A signup or
            subscription is only counted when the event carries a user id.
          </p>
        </Panel>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Acquisition funnel" subtitle="Visitors to revenue. Conversion steps require a verified account.">
          <div className="space-y-3">
            {(
              [
                ["Visitors", metrics.funnel.visitors],
                ["Signups", metrics.funnel.signups],
                ["Activations", metrics.funnel.activations],
                ["Revenue", metrics.funnel.revenue],
              ] as const
            ).map(([label, value]) => {
              const pct = metrics.funnel.visitors > 0 ? Math.round((value / metrics.funnel.visitors) * 100) : 0;
              return (
                <div key={label}>
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-medium text-ink">{label}</span>
                    <span className="tabular-nums text-graphite">
                      {value} <span className="text-stone">· {pct}%</span>
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-line/60">
                    <div
                      className="h-full rounded-full bg-cobalt transition-[width] duration-500"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
            <p className="text-[11px] leading-relaxed text-stone">
              Visitor→signup {metrics.funnel.visitorToSignup ?? "n/a"}% · signup→activation{" "}
              {metrics.funnel.signupToActivation ?? "n/a"}% · activation→revenue{" "}
              {metrics.funnel.activationToRevenue ?? "n/a"}%
            </p>
          </div>
        </Panel>

        <Panel title="Daily trend" subtitle="Visitors and signups per day">
          <GrowthTrendChart
            data={metrics.byDay.map((row) => ({
              date: row.date.slice(5),
              visitors: row.visitors,
              pageviews: row.pageviews,
              signups: row.signups,
              activations: row.activations,
            }))}
          />
        </Panel>
      </div>

      <Panel title="Product comparison" subtitle="Same range, same rules. Products with no collected events say so.">
        {comparisonRows.every((row) => row.metrics.visitors === 0 && row.metrics.signups === 0) ? (
          <EmptyNote>No collected events for any product in this range.</EmptyNote>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                <TableHead className="text-right">Visitors</TableHead>
                <TableHead className="text-right">Signups</TableHead>
                <TableHead className="text-right">Activations</TableHead>
                <TableHead className="text-right">Revenue</TableHead>
                <TableHead className="text-right">Visitor→signup</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {comparisonRows.map((row) => (
                <TableRow key={row.product.product_key}>
                  <TableCell>
                    <Link href={`/admin/growth-dashboard?product=${row.product.product_key}`} className="font-medium text-ink underline">
                      {row.product.name}
                    </Link>
                    {row.product.status !== "active" && (
                      <span className="ml-2 text-[11px] text-stone">({row.product.status})</span>
                    )}
                  </TableCell>
                  {row.metrics.visitors === 0 && row.metrics.signups === 0 && row.metrics.activations === 0 ? (
                    <TableCell colSpan={5} className="text-right text-[12px] text-stone">
                      No data yet
                    </TableCell>
                  ) : (
                    <>
                      <TableCell className="text-right tabular-nums">{row.metrics.visitors}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.metrics.signups}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.metrics.activations}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.metrics.revenueEvents}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.metrics.conversionRate ?? "n/a"}%</TableCell>
                    </>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Traffic sources" subtitle="Visitors, signups and activations by source / medium">
          {metrics.bySource.length === 0 ? (
            <EmptyNote>No attributed traffic in this range.</EmptyNote>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Source</TableHead>
                  <TableHead className="text-right">Visitors</TableHead>
                  <TableHead className="text-right">Signups</TableHead>
                  <TableHead className="text-right">Activations</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {metrics.bySource.map((row) => (
                  <TableRow key={row.source}>
                    <TableCell>{row.source}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.visitors}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.signups}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.activations}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Panel>

        <Panel title="Campaign performance" subtitle="UTM campaigns with attributed visitors">
          {metrics.byCampaign.length === 0 ? (
            <EmptyNote>No campaign traffic in this range.</EmptyNote>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Campaign</TableHead>
                  <TableHead>Source</TableHead>
                  <TableHead className="text-right">Visitors</TableHead>
                  <TableHead className="text-right">Signups</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {metrics.byCampaign.map((row) => (
                  <TableRow key={row.campaign}>
                    <TableCell>{row.campaign}</TableCell>
                    <TableCell className="text-graphite">{row.source} / {row.medium}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.visitors}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.signups}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Panel>
      </div>

      <Panel
        title="Visitor return (7 days)"
        subtitle="Anonymous visitors who came back on a later day within 7 days of their real first appearance. This is site return, not product-user retention."
      >
        {retention.length === 0 ? (
          <EmptyNote>No cohorts with enough history yet.</EmptyNote>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cohort</TableHead>
                <TableHead className="text-right">Visitors</TableHead>
                <TableHead className="text-right">Returned</TableHead>
                <TableHead className="text-right">Rate</TableHead>
                <TableHead className="text-right">Window</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {retention.map((row) => (
                <TableRow key={row.cohort}>
                  <TableCell>{row.cohort}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.visitors}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.returning}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.rate ?? "n/a"}%</TableCell>
                  <TableCell className="text-right text-[12px] text-stone">
                    {row.matured ? "complete" : "immature"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>

      <Panel title="Event volume" subtitle="All growth events recorded in this range">
        {metrics.byEvent.length === 0 ? (
          <EmptyNote>No events recorded.</EmptyNote>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Event</TableHead>
                <TableHead className="text-right">Count</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {metrics.byEvent.map((row) => (
                <TableRow key={row.event}>
                  <TableCell>{row.event}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.count}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>

      <p className="text-[11px] leading-relaxed text-stone">
        Data is collected first-party and stored with hashed visitor ids. It excludes bots, internal traffic and test
        accounts. No rankings, reviews, backlinks or AI citations are implied.
      </p>
    </div>
  );
}
