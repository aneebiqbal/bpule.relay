import Link from "next/link";
import { DashHeader, Panel, StatTile, EmptyNote, Segmented, Pill } from "@/components/dashboard/kit";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { requireGrowthAccess } from "@/lib/auth/growth";
import { createScoutStore } from "@/lib/store";
import { listGrowthEventRows, getGrowthFreshness } from "@/lib/growth/server";
import { getBaselineSnapshot } from "@/lib/growth/snapshot";
import {
  compareMetrics,
  summarizeGrowth,
  type GrowthMetrics,
  type MetricComparison,
} from "@/lib/growth/metrics";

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
  const compare =
    params.compare === "baseline" ? "baseline" : params.compare === "none" ? "none" : "previous";

  const from = typeof params.from === "string" ? params.from : dateString(rangeDays - 1);
  const to = typeof params.to === "string" ? params.to : dateString(0);

  const store = await createScoutStore();
  const client = store.getSupabaseClient();

  const baseline = compare === "baseline" ? await getBaselineSnapshot(client, from) : null;

  const [currentRows, previousRows, freshness] = await Promise.all([
    listGrowthEventRows(client, { from, to }),
    compare === "previous"
      ? listGrowthEventRows(client, {
          from: dateString(rangeDays * 2 - 1),
          to: dateString(rangeDays),
        })
      : Promise.resolve([]),
    getGrowthFreshness(client),
  ]);

  const metrics: GrowthMetrics = summarizeGrowth(currentRows, { from, to });  const comparison: MetricComparison | undefined =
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

  const query = `range=${rangeDays}${compare === "none" ? "&compare=none" : ""}`;
  const exportQuery = `from=${from}&to=${to}&range=${rangeDays}`;

  return (
    <div className="space-y-6 pb-10">
      <DashHeader
        eyebrow="Growth"
        title="Organic growth & marketing analytics"
        subtitle="First-party, privacy-safe acquisition, conversion, activation, retention and revenue. Bots, internal traffic and test accounts are excluded."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/api/growth/report?${exportQuery}&format=csv`}
              className="rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:border-ink/20"
            >
              Export CSV
            </Link>
            <Link
              href={`/api/growth/report?${exportQuery}&format=markdown`}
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
          hrefFor={(value) => `/admin/growth-dashboard?range=${value}${compare === "none" ? "&compare=none" : ""}`}
          options={[
            { value: "7", label: "7 days" },
            { value: "30", label: "30 days" },
            { value: "90", label: "90 days" },
          ]}
        />
        <Segmented
          label="Comparison"
          value={compare}
          hrefFor={(value) => `/admin/growth-dashboard?range=${rangeDays}&compare=${value}`}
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

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Daily trend" subtitle="Visitors and conversions per day">
          {metrics.byDay.length === 0 ? (
            <EmptyNote>No activity in this range.</EmptyNote>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead className="text-right">Visitors</TableHead>
                  <TableHead className="text-right">Page views</TableHead>
                  <TableHead className="text-right">Signups</TableHead>
                  <TableHead className="text-right">Activations</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {metrics.byDay.map((row) => (
                  <TableRow key={row.date}>
                    <TableCell>{row.date}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.visitors}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.pageviews}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.signups}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.activations}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Panel>

        <Panel title="Visitor return (7 days)" subtitle="Anonymous visitors who came back within 7 days, by first-seen week. This is site return, not product-user retention.">
          {metrics.retention.length === 0 ? (
            <EmptyNote>No cohorts in this range.</EmptyNote>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Cohort</TableHead>
                  <TableHead className="text-right">Visitors</TableHead>
                  <TableHead className="text-right">Returned</TableHead>
                  <TableHead className="text-right">Rate</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {metrics.retention.map((row) => (
                  <TableRow key={row.cohort}>
                    <TableCell>{row.cohort}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.visitors}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.returning}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.rate ?? "n/a"}%</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Panel>
      </div>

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
        Data is collected first-party by Relay and stored with hashed visitor ids. It excludes bots,
        internal traffic and test accounts. No rankings, reviews, backlinks or AI citations are implied.
      </p>
    </div>
  );
}
