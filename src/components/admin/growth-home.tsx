"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { DashHeader, Panel, Pill, StatTile, EmptyNote, Meter } from "@/components/dashboard/kit";
import type { GrowthProduct } from "@/lib/growth/products";
import type { GrowthOpportunity, OpportunityStatus } from "@/lib/growth/opportunities";
import type { QueueItem, DailyReportSummary } from "@/lib/growth/queue";
import type { GrowthMetrics } from "@/lib/growth/metrics";
import type { GrowthConfigStatus } from "@/lib/growth/server";
import { ProductSwitcher } from "./product-switcher";

interface Props {
  products: GrowthProduct[];
  product: GrowthProduct;
  queue: QueueItem[];
  opportunities: GrowthOpportunity[];
  report: DailyReportSummary | null;
  metrics: GrowthMetrics;
  config: GrowthConfigStatus;
}

const PRIORITY_TONE: Record<string, "danger" | "warning" | "cobalt" | "neutral"> = {
  high: "danger",
  medium: "warning",
  low: "cobalt",
};

const STATUS_TONE: Record<string, "success" | "warning" | "neutral" | "orange" | "cobalt"> = {
  new: "orange",
  approved: "cobalt",
  active: "cobalt",
  done: "success",
  dismissed: "neutral",
};

export function GrowthHome({
  products,
  product,
  queue,
  opportunities,
  report,
  metrics,
  config,
}: Props) {
  const router = useRouter();
  const [tab, setTab] = useState<string>("today");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [researching, setResearching] = useState(false);
  const [researchResult, setResearchResult] = useState<string | null>(null);
  const [evidenceFor, setEvidenceFor] = useState<Record<string, string>>({});
  const [profile, setProfile] = useState({
    tagline: product.tagline ?? "",
    website: product.website ?? "",
    positioning: product.positioning ?? "",
    audience: product.audience ?? "",
    competitors: product.competitors.join("\n"),
    goals: product.goals.join("\n"),
    channels: product.channels.join("\n"),
    status: product.status,
  });

  async function call(path: string, init?: RequestInit) {
    const response = await fetch(path, {
      headers: { "Content-Type": "application/json" },
      ...init,
    });
    return response;
  }

  function flash(text: string) {
    setMessage(text);
    setTimeout(() => setMessage(null), 3500);
  }

  async function setStatus(id: string, status: OpportunityStatus) {
    setBusy(id);
    const response = await call("/api/admin/growth/opportunities", {
      method: "PATCH",
      body: JSON.stringify({ id, status }),
    });
    setBusy(null);
    if (response.ok) {
      flash(status === "dismissed" ? "Dismissed." : `Marked ${status}.`);
      router.refresh();
    } else {
      flash("Could not update the opportunity.");
    }
  }

  async function completeQueue(item: QueueItem) {
    const evidence = (evidenceFor[item.id] ?? "").trim();
    if (!evidence) {
      flash("Add completion evidence before marking this done.");
      return;
    }
    setBusy(item.id);
    const response = await call("/api/admin/growth/queue", {
      method: "PATCH",
      body: JSON.stringify({ id: item.id, status: "done", evidence }),
    });
    setBusy(null);
    if (response.ok) {
      flash("Done — evidence recorded.");
      router.refresh();
    } else {
      flash("Could not complete the item.");
    }
  }

  async function runResearch() {
    setResearching(true);
    setResearchResult(null);
    try {
      const response = await call("/api/admin/growth/research", {
        method: "POST",
        body: JSON.stringify({ product: product.product_key }),
      });
      const json = (await response.json().catch(() => ({}))) as {
        results?: Array<{ found?: number; saved?: number; partial?: boolean }>;
      };
      const first = json.results?.[0];
      if (response.ok && first) {
        setResearchResult(
          `Found ${first.found ?? 0} opportunities, saved ${first.saved ?? 0} for approval.` +
            (first.partial ? " Some public sources could not be read." : ""),
        );
        router.refresh();
      } else {
        setResearchResult("Research could not run. Check that an AI provider is configured.");
      }
    } finally {
      setResearching(false);
    }
  }

  async function saveProfile() {
    setBusy("profile");
    const response = await call("/api/admin/growth", {
      method: "PUT",
      body: JSON.stringify({
        productKey: product.product_key,
        tagline: profile.tagline,
        website: profile.website,
        positioning: profile.positioning,
        audience: profile.audience,
        competitors: profile.competitors.split("\n").filter(Boolean),
        goals: profile.goals.split("\n").filter(Boolean),
        channels: profile.channels.split("\n").filter(Boolean),
        status: profile.status,
      }),
    });
    setBusy(null);
    flash(response.ok ? "Product profile saved." : "Could not save the product profile.");
    if (response.ok) router.refresh();
  }

  const approvals = opportunities.filter((item) => item.status === "new");
  const issues = queue.filter((item) => item.kind === "issue");
  const doneQueue = queue.filter((item) => item.status === "done");
  const openQueue = queue.filter((item) => item.status !== "done");

  const tabs = [
    { id: "today", label: "Today" },
    { id: "opportunities", label: `Opportunities (${approvals.length})` },
    { id: "products", label: "Products" },
    { id: "report", label: "Report" },
  ];

  return (
    <div className="space-y-6 pb-10">
      <DashHeader
        eyebrow="Growth"
        title={`${product.name} growth workspace`}
        subtitle="Prioritized actions, evidence-backed opportunities and measured outcomes. Research is a draft for a human to approve — nothing executes itself."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ProductSwitcher
              products={products.map((item) => ({
                product_key: item.product_key,
                name: item.name,
                tagline: item.tagline,
                status: item.status,
              }))}
              value={product.product_key}
            />
            <button
              type="button"
              onClick={runResearch}
              disabled={researching}
              className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {researching ? "Researching…" : "Run AI research"}
            </button>
          </div>
        }
      />

      {config.hashSecret === "missing" && (
        <Panel title="Hashing secret missing" subtitle="Production cannot record growth events until RELAY_GROWTH_HASH_SECRET is set.">
          <p className="text-[13px] text-graphite">
            Ingestion is failing closed. Set <code className="font-mono text-[12px]">RELAY_GROWTH_HASH_SECRET</code> in
            the production environment and redeploy. No events are being silently hashed with a development salt.
          </p>
        </Panel>
      )}
      {config.hashSecret === "development" && (
        <Panel title="Development hashing salt" subtitle="Local only. Production requires its own secret.">
          <p className="text-[13px] text-graphite">
            Visitor hashes use the local development salt. Set <code className="font-mono text-[12px]">RELAY_GROWTH_HASH_SECRET</code> before production.
          </p>
        </Panel>
      )}
      {!config.internalIps && !config.internalHostnames && (
        <Panel title="Internal traffic is not excluded" subtitle="The exclusion filter is armed but has no internal ranges configured.">
          <p className="text-[13px] text-graphite">
            Set <code className="font-mono text-[12px]">RELAY_INTERNAL_IPS</code> and{" "}
            <code className="font-mono text-[12px]">RELAY_ANALYTICS_EXCLUDE_HOSTNAMES</code> so office and staging visits do not
            count as acquisition.
          </p>
        </Panel>
      )}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Growth workspace">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors ${
              tab === item.id
                ? "border-ink/20 bg-bone-raised text-ink"
                : "border-line bg-bone text-stone hover:text-ink"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {message && <p className="text-[12px] text-cobalt-ink">{message}</p>}
      {researchResult && <p className="text-[12px] text-graphite">{researchResult}</p>}

      {tab === "today" && (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <Panel
              title="Today's prioritized actions"
              subtitle="Built from approved opportunities, planned experiments and due content. Done requires evidence."
            >
              {openQueue.length === 0 ? (
                <EmptyNote>No open actions. Approve an opportunity or run research to populate the queue.</EmptyNote>
              ) : (
                <ul className="divide-y divide-line/60">
                  {openQueue.map((item) => (
                    <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-ink">{item.title}</p>
                          {item.detail && <p className="mt-0.5 text-[12px] text-graphite">{item.detail}</p>}
                          <p className="mt-1 text-[11px] text-stone">
                            {item.kind}
                            {item.due_date ? ` · due ${item.due_date}` : ""}
                            {item.status === "blocked" ? " · blocked" : ""}
                          </p>
                        </div>
                        <Pill tone={item.status === "blocked" ? "warning" : "neutral"}>{item.status}</Pill>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={evidenceFor[item.id] ?? ""}
                          onChange={(event) =>
                            setEvidenceFor((prev) => ({ ...prev, [item.id]: event.target.value }))
                          }
                          placeholder="Completion evidence (URL or measurement)"
                          className="min-w-0 flex-1 rounded-lg border border-line bg-bone px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-ink/30"
                        />
                        <button
                          type="button"
                          onClick={() => completeQueue(item)}
                          disabled={busy === item.id}
                          className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-opacity hover:opacity-90 disabled:opacity-50"
                        >
                          Mark done
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="Needs a human decision" subtitle="Researched opportunities await approval before any work starts.">
              {approvals.length === 0 ? (
                <EmptyNote>No opportunities awaiting approval.</EmptyNote>
              ) : (
                <ul className="space-y-3">
                  {approvals.map((item) => (
                    <li key={item.id} className="rounded-lg border border-line bg-bone p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-ink">{item.title}</p>
                          <p className="mt-0.5 text-[12px] text-graphite">{item.summary}</p>
                        </div>
                        <Pill tone={PRIORITY_TONE[item.priority ?? "neutral"]}>{item.priority ?? "unrated"}</Pill>
                      </div>
                      {item.evidence.length > 0 && (
                        <p className="mt-2 text-[11px] text-stone">
                          Evidence:{" "}
                          {item.evidence
                            .map((entry) => entry.url ?? entry.source)
                            .filter(Boolean)
                            .join(", ")}
                        </p>
                      )}
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          onClick={() => setStatus(item.id, "approved")}
                          disabled={busy === item.id}
                          className="rounded-lg border border-line px-2.5 py-1 text-[11px] font-medium text-ink hover:border-ink/20 disabled:opacity-50"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => setStatus(item.id, "dismissed")}
                          disabled={busy === item.id}
                          className="rounded-lg border border-line px-2.5 py-1 text-[11px] font-medium text-stone hover:text-orange disabled:opacity-50"
                        >
                          Dismiss
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>

          <div className="space-y-4">
            <Panel title="Today's outcome" subtitle="Measured, first-party. Empty means no traffic recorded, not proof of zero.">
              <div className="grid grid-cols-2 gap-3">
                <StatTile label="Visitors" value={metrics.visitors} />
                <StatTile label="Signups" value={metrics.signups} />
                <StatTile label="Activations" value={metrics.activations} />
                <StatTile label="Revenue" value={metrics.revenueEvents} />
              </div>
              {metrics.unverifiedConversions > 0 && (
                <p className="mt-3 text-[11px] text-orange">
                  {metrics.unverifiedConversions} conversion event(s) were refused because they were not tied to an account.
                </p>
              )}
              {report && (
                <div className="mt-3 space-y-1.5">
                  {report.notes.map((note) => (
                    <p key={note} className="text-[12px] text-graphite">
                      · {note}
                    </p>
                  ))}
                </div>
              )}
            </Panel>

            <Panel title="Queue progress" subtitle="Open versus completed actions.">
              <Meter value={doneQueue.length} max={Math.max(queue.length, 1)} label="Queue completion" />
              <p className="mt-2 text-[12px] text-graphite">
                {doneQueue.length} of {queue.length} complete
              </p>
            </Panel>

            <Panel title="Issues" subtitle="Data-quality and blocking items.">
              {issues.length === 0 ? (
                <EmptyNote>No open issues.</EmptyNote>
              ) : (
                <ul className="space-y-2">
                  {issues.map((item) => (
                    <li key={item.id} className="text-[12px] text-graphite">
                      · {item.title}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </div>
      )}

      {tab === "opportunities" && (
        <Panel
          title="Evidence-backed opportunities"
          subtitle="Each finding cites a public source and carries an effort, priority and execution steps. Approve to add it to the queue."
          action={
            <Pill tone={approvals.length > 0 ? "orange" : "neutral"}>
              {approvals.length} awaiting approval
            </Pill>
          }
        >
          {opportunities.length === 0 ? (
            <EmptyNote>
              No opportunities recorded. Run AI research, or add one manually from a public source.
            </EmptyNote>
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              {opportunities.map((item) => (
                <article key={item.id} className="flex flex-col rounded-lg border border-line bg-bone p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-mono-medium text-[10px] uppercase tracking-[0.14em] text-stone">{item.kind}</p>
                      <h3 className="mt-1 text-[14px] font-medium text-ink">{item.title}</h3>
                    </div>
                    <Pill tone={STATUS_TONE[item.status] ?? "neutral"}>{item.status}</Pill>
                  </div>
                  {item.summary && <p className="mt-2 text-[12px] leading-relaxed text-graphite">{item.summary}</p>}
                  {item.expected_impact && (
                    <p className="mt-2 text-[12px] text-graphite">
                      <span className="font-medium text-ink">Expected impact:</span> {item.expected_impact}
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Pill tone={PRIORITY_TONE[item.priority ?? "neutral"]}>priority {item.priority ?? "n/a"}</Pill>
                    <Pill tone="neutral">effort {item.effort ?? "n/a"}</Pill>
                    <Pill tone="neutral">confidence {item.confidence ?? "n/a"}</Pill>
                  </div>
                  {item.evidence.length > 0 && (
                    <ul className="mt-3 space-y-1 border-t border-line/60 pt-2">
                      {item.evidence.map((entry, index) => (
                        <li key={`${entry.url ?? entry.source}-${index}`} className="text-[11px] text-stone">
                          · {entry.source}
                          {entry.url ? (
                            <>
                              {" "}
                              <a href={entry.url} target="_blank" rel="noreferrer" className="underline">
                                {entry.url}
                              </a>
                            </>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                  {item.execution_steps.length > 0 && (
                    <ol className="mt-3 list-decimal space-y-1 pl-4 text-[12px] text-graphite">
                      {item.execution_steps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                  )}
                  {(item.status === "new" || item.status === "approved") && (
                    <div className="mt-3 flex gap-2">
                      {item.status === "new" && (
                        <button
                          type="button"
                          onClick={() => setStatus(item.id, "approved")}
                          disabled={busy === item.id}
                          className="rounded-lg border border-line px-2.5 py-1 text-[11px] font-medium text-ink hover:border-ink/20 disabled:opacity-50"
                        >
                          Approve
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setStatus(item.id, "dismissed")}
                        disabled={busy === item.id}
                        className="rounded-lg border border-line px-2.5 py-1 text-[11px] font-medium text-stone hover:text-orange disabled:opacity-50"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </Panel>
      )}

      {tab === "products" && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Panel title={`${product.name} profile`} subtitle="Positioning, audience, competitors, goals and channels. Qualitative only." className="lg:col-span-2">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block sm:col-span-2">
                <span className="text-[12px] font-medium text-graphite">Tagline</span>
                <input
                  className="mt-1 w-full rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[13px] text-ink outline-none focus:border-ink/30"
                  value={profile.tagline}
                  onChange={(event) => setProfile((prev) => ({ ...prev, tagline: event.target.value }))}
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="text-[12px] font-medium text-graphite">Website</span>
                <input
                  className="mt-1 w-full rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[13px] text-ink outline-none focus:border-ink/30"
                  value={profile.website}
                  onChange={(event) => setProfile((prev) => ({ ...prev, website: event.target.value }))}
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="text-[12px] font-medium text-graphite">Positioning</span>
                <textarea
                  className="mt-1 min-h-[64px] w-full rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[13px] text-ink outline-none focus:border-ink/30"
                  value={profile.positioning}
                  onChange={(event) => setProfile((prev) => ({ ...prev, positioning: event.target.value }))}
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="text-[12px] font-medium text-graphite">Audience</span>
                <textarea
                  className="mt-1 min-h-[64px] w-full rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[13px] text-ink outline-none focus:border-ink/30"
                  value={profile.audience}
                  onChange={(event) => setProfile((prev) => ({ ...prev, audience: event.target.value }))}
                />
              </label>
              {(
                [
                  ["competitors", "Competitors (one per line)"],
                  ["goals", "Goals (one per line)"],
                  ["channels", "Channels (one per line)"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="block">
                  <span className="text-[12px] font-medium text-graphite">{label}</span>
                  <textarea
                    className="mt-1 min-h-[80px] w-full rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[13px] text-ink outline-none focus:border-ink/30"
                    value={profile[key]}
                    onChange={(event) => setProfile((prev) => ({ ...prev, [key]: event.target.value }))}
                  />
                </label>
              ))}
              <label className="block">
                <span className="text-[12px] font-medium text-graphite">Status</span>
                <select
                  className="mt-1 w-full rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[13px] text-ink outline-none focus:border-ink/30"
                  value={profile.status}
                  onChange={(event) =>
                    setProfile((prev) => ({ ...prev, status: event.target.value as typeof prev.status }))
                  }
                >
                  <option value="active">active</option>
                  <option value="paused">paused</option>
                  <option value="sunset">sunset</option>
                </select>
              </label>
            </div>
            <button
              type="button"
              onClick={saveProfile}
              disabled={busy === "profile"}
              className="mt-3 rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              Save profile
            </button>
          </Panel>

          <Panel title="Portfolio" subtitle="Every product in the workspace.">
            <ul className="divide-y divide-line/60">
              {products.map((item) => (
                <li key={item.product_key} className="py-2.5 first:pt-0 last:pb-0">
                  <p className="text-[13px] font-medium text-ink">{item.name}</p>
                  <p className="text-[12px] text-graphite">{item.tagline ?? "—"}</p>
                  <p className="mt-0.5 text-[11px] text-stone">
                    {item.website ?? "no website recorded"} · {item.status}
                  </p>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      )}

      {tab === "report" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Panel title="Daily report" subtitle={report ? `For ${report.date}. Automatic; regenerate nightly.` : "Not generated yet."}>
            {!report ? (
              <EmptyNote>No daily report for this date yet. The nightly cron writes one.</EmptyNote>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <StatTile label="Visitors" value={report.metrics.visitors} sub={`prev ${report.previous.visitors}`} />
                  <StatTile label="Signups" value={report.metrics.signups} sub={`prev ${report.previous.signups}`} />
                  <StatTile label="Activations" value={report.metrics.activations} sub={`prev ${report.previous.activations}`} />
                  <StatTile label="Page views" value={report.metrics.pageviews} />
                </div>
                <div>
                  <p className="text-mono-medium text-[10px] uppercase tracking-[0.14em] text-stone">Opportunities</p>
                  <p className="mt-1 text-[12px] text-graphite">
                    {Object.entries(report.opportunities)
                      .map(([status, count]) => `${status}: ${count}`)
                      .join(" · ")}
                  </p>
                </div>
                <div>
                  <p className="text-mono-medium text-[10px] uppercase tracking-[0.14em] text-stone">Experiments</p>
                  <p className="mt-1 text-[12px] text-graphite">
                    {Object.entries(report.experiments).length === 0
                      ? "none recorded"
                      : Object.entries(report.experiments)
                          .map(([status, count]) => `${status}: ${count}`)
                          .join(" · ")}
                  </p>
                </div>
                <div>
                  <p className="text-mono-medium text-[10px] uppercase tracking-[0.14em] text-stone">Visitor return</p>
                  {report.retention.length === 0 ? (
                    <p className="mt-1 text-[12px] text-graphite">No matured cohorts yet.</p>
                  ) : (
                    <ul className="mt-1 space-y-1 text-[12px] text-graphite">
                      {report.retention.map((cohort) => (
                        <li key={cohort.cohort}>
                          {cohort.cohort}: {cohort.rate ?? "n/a"}%
                          {cohort.matured ? "" : " (immature)"}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </Panel>

          <Panel title="Funnel" subtitle="Visitors to revenue. Conversions count only when tied to a real account.">
            <div className="space-y-3">
              {(
                [
                  ["Visitors", metrics.funnel.visitors, metrics.funnel.visitors],
                  ["Signups", metrics.funnel.signups, metrics.funnel.visitors],
                  ["Activations", metrics.funnel.activations, metrics.funnel.visitors],
                  ["Revenue", metrics.funnel.revenue, metrics.funnel.visitors],
                ] as const
              ).map(([label, value, total]) => (
                <div key={label}>
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-medium text-ink">{label}</span>
                    <span className="tabular-nums text-graphite">
                      {value}
                      <span className="text-stone">
                        {" "}
                        · {total > 0 ? Math.round((value / total) * 100) : 0}%
                      </span>
                    </span>
                  </div>
                  <Meter value={value} max={Math.max(total, 1)} label={label} className="mt-1" />
                </div>
              ))}
              <p className="text-[11px] leading-relaxed text-stone">
                Visitor→signup {metrics.funnel.visitorToSignup ?? "n/a"}% · signup→activation{" "}
                {metrics.funnel.signupToActivation ?? "n/a"}% · activation→revenue{" "}
                {metrics.funnel.activationToRevenue ?? "n/a"}%
              </p>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
