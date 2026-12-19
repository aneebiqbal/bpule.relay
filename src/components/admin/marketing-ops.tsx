"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { EmptyNote, Panel, Pill } from "@/components/dashboard/kit";
import type { MarketingTable } from "@/lib/growth/marketing";

type Rows = Record<MarketingTable, Record<string, unknown>[]>;

interface FieldDef {
  name: string;
  label: string;
  type?: "text" | "textarea" | "select" | "date" | "checkbox" | "url";
  options?: string[];
  placeholder?: string;
  required?: boolean;
}

const KEYWORD_FIELDS: FieldDef[] = [
  { name: "keyword", label: "Keyword", required: true, placeholder: "relay crm for founders" },
  { name: "intent", label: "Search intent", placeholder: "commercial / informational" },
  { name: "priority", label: "Priority", type: "select", options: ["high", "medium", "low"] },
  { name: "target_page", label: "Target page", placeholder: "/pricing" },
  { name: "status", label: "Status", type: "select", options: ["researching", "targeting", "ranking", "abandoned"] },
  { name: "notes", label: "Notes", type: "textarea" },
];

const EXPERIMENT_FIELDS: FieldDef[] = [
  { name: "title", label: "Experiment", required: true, placeholder: "Rewrite pricing H1 around outcome" },
  { name: "hypothesis", label: "Hypothesis", type: "textarea" },
  { name: "change_summary", label: "Change made", type: "textarea" },
  { name: "status", label: "Status", type: "select", options: ["draft", "awaiting_approval", "planned", "running", "won", "lost", "abandoned"] },
  { name: "metric", label: "Metric", placeholder: "visitor-to-signup" },
  { name: "start_date", label: "Start", type: "date" },
  { name: "end_date", label: "End", type: "date" },
  { name: "baseline_value", label: "Baseline", placeholder: "12.4%" },
  { name: "result_value", label: "Result", placeholder: "14.1%" },
  { name: "learning", label: "Learning", type: "textarea" },
  { name: "evidence_url", label: "Evidence URL", type: "url" },
  { name: "notes", label: "Notes", type: "textarea" },
];

const OBSERVATION_FIELDS: FieldDef[] = [
  { name: "query", label: "Query", required: true, placeholder: "best crm for freelance founders" },
  {
    name: "platform",
    label: "Platform",
    type: "select",
    options: ["google", "bing", "chatgpt", "gemini", "claude", "perplexity"],
    required: true,
  },
  { name: "brand_entity", label: "Brand / product entity", placeholder: "Relay" },
  { name: "cited", label: "Cited as a source", type: "checkbox" },
  { name: "citation_url", label: "Citation URL", type: "url" },
  { name: "competitor_mentioned", label: "Competitor mentioned", placeholder: "Competitor name" },
  { name: "intent", label: "Audience intent", placeholder: "comparison / alternatives" },
  { name: "observed_at", label: "Observed on", type: "date" },
  { name: "notes", label: "Notes", type: "textarea" },
];

const CALENDAR_FIELDS: FieldDef[] = [
  { name: "title", label: "Title", required: true, placeholder: "Docs: follow-ups guide" },
  { name: "channel", label: "Channel", placeholder: "Docs / Blog / X / Newsletter" },
  { name: "publish_date", label: "Publish date", type: "date" },
  { name: "status", label: "Status", type: "select", options: ["idea", "drafting", "scheduled", "published"] },
  { name: "owner", label: "Owner" },
  { name: "url", label: "URL", type: "url" },
  { name: "notes", label: "Notes", type: "textarea" },
];

const SECTIONS: Array<{
  table: MarketingTable;
  label: string;
  subtitle: string;
  fields: FieldDef[];
}> = [
  { table: "marketing_keywords", label: "Keywords", subtitle: "Target terms, intent and the page each should rank for.", fields: KEYWORD_FIELDS },
  { table: "marketing_experiments", label: "Experiments", subtitle: "Optimization changes with a baseline and a measured result.", fields: EXPERIMENT_FIELDS },
  { table: "marketing_observations", label: "AI visibility", subtitle: "Human-recorded answers from AI search platforms. No citation is implied unless recorded.", fields: OBSERVATION_FIELDS },
  { table: "marketing_calendar", label: "Calendar", subtitle: "Planned and published content.", fields: CALENDAR_FIELDS },
];

function blank(fields: FieldDef[]): Record<string, unknown> {
  return Object.fromEntries(fields.map((field) => [field.name, field.type === "checkbox" ? false : ""]));
}

function Field({ field, value, onChange }: { field: FieldDef; value: unknown; onChange: (value: unknown) => void }) {
  const base =
    "mt-1 w-full rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[13px] text-ink outline-none focus:border-ink/30";
  return (
    <label className="block">
      <span className="text-[12px] font-medium text-graphite">{field.label}</span>
      {field.type === "textarea" ? (
        <textarea className={`${base} min-h-[64px]`} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />
      ) : field.type === "select" ? (
        <select className={base} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)}>
          <option value="">—</option>
          {field.options?.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      ) : field.type === "checkbox" ? (
        <input type="checkbox" className="mt-2" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} />
      ) : (
        <input
          type={field.type === "date" ? "date" : field.type === "url" ? "url" : "text"}
          className={base}
          value={String(value ?? "")}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </label>
  );
}

function EntitySection({
  section,
  rows,
  productKey = "relay",
  action,
}: {
  section: (typeof SECTIONS)[number];
  rows: Record<string, unknown>[];
  productKey?: string;
  action?: React.ReactNode;
}) {
  const router = useRouter();
  const [form, setForm] = useState<Record<string, unknown>>(blank(section.fields));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  function edit(row: Record<string, unknown>) {
    setEditingId(String(row.id ?? ""));
    const next = blank(section.fields);
    for (const field of section.fields) {
      if (row[field.name] !== undefined && row[field.name] !== null) next[field.name] = row[field.name];
    }
    setForm(next);
    setMessage(null);
  }

  function reset() {
    setEditingId(null);
    setForm(blank(section.fields));
  }

  async function save() {
    setBusy(true);
    setMessage(null);
    const response = await fetch("/api/admin/marketing", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ table: section.table, id: editingId, product: productKey, ...form }),
    });
    setBusy(false);
    if (response.ok) {
      reset();
      router.refresh();
    } else {
      setMessage("Save failed. Check the required fields.");
    }
  }

  async function remove(id: string) {
    setBusy(true);
    await fetch("/api/admin/marketing", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ table: section.table, id, product: productKey }),
    });
    setBusy(false);
    router.refresh();
  }

  /** Human approval gate: draft / awaiting_approval → planned. */
  async function approve(row: Record<string, unknown>) {
    setBusy(true);
    await fetch("/api/admin/marketing", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        table: section.table,
        id: String(row.id),
        product: productKey,
        status: "planned",
        approve: true,
      }),
    });
    setBusy(false);
    router.refresh();
  }

  return (
    <Panel title={section.label} subtitle={section.subtitle} action={action}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {section.fields.map((field) => (
          <Field
            key={field.name}
            field={field}
            value={form[field.name]}
            onChange={(value) => setForm((prev) => ({ ...prev, [field.name]: value }))}
          />
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={save}
          disabled={busy}
          className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {editingId ? "Save changes" : "Add record"}
        </button>
        {editingId && (
          <button
            type="button"
            onClick={reset}
            className="rounded-lg border border-line px-3 py-1.5 text-[12px] font-medium text-graphite"
          >
            Cancel edit
          </button>
        )}
        {message && <span className="text-[12px] text-orange">{message}</span>}
      </div>

      <div className="mt-4">
        {rows.length === 0 ? (
          <EmptyNote>No {section.label.toLowerCase()} recorded yet.</EmptyNote>
        ) : (
          <ul className="divide-y divide-line/60">
            {rows.map((row) => (
              <li key={String(row.id)} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-ink">
                    {String(row[section.fields[0].name] ?? "—")}
                  </p>
                  <p className="text-[12px] text-graphite">
                    {section.table === "marketing_observations"
                      ? `${row.platform} · ${row.observed_at ?? ""}`
                      : [row.status, row.intent, row.channel, row.publish_date]
                          .filter(Boolean)
                          .map(String)
                          .join(" · ")}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Pill tone="neutral">{String(row.status ?? row.platform ?? "")}</Pill>
                  {section.table === "marketing_experiments" &&
                    (row.status === "draft" || row.status === "awaiting_approval") && (
                      <button
                        type="button"
                        onClick={() => approve(row)}
                        disabled={busy}
                        className="rounded-lg border border-line px-2.5 py-1 text-[11px] font-medium text-ink hover:border-ink/20 disabled:opacity-50"
                      >
                        Approve
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={() => edit(row)}
                    className="rounded-lg border border-line px-2.5 py-1 text-[11px] font-medium text-graphite"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(String(row.id))}
                    disabled={busy}
                    className="rounded-lg border border-line px-2.5 py-1 text-[11px] font-medium text-stone hover:text-orange"
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

function UtmBuilder() {
  const [base, setBase] = useState("https://relay.bpulse.dev/pricing");
  const [source, setSource] = useState("");
  const [medium, setMedium] = useState("");
  const [campaign, setCampaign] = useState("");
  const [content, setContent] = useState("");
  const [term, setTerm] = useState("");
  const [copied, setCopied] = useState(false);

  const params = new URLSearchParams();
  if (source) params.set("utm_source", source);
  if (medium) params.set("utm_medium", medium);
  if (campaign) params.set("utm_campaign", campaign);
  if (content) params.set("utm_content", content);
  if (term) params.set("utm_term", term);
  const query = params.toString();
  const url = query ? `${base}${base.includes("?") ? "&" : "?"}${query}` : base;

  return (
    <Panel title="UTM link builder" subtitle="First-touch attribution is stored once per visitor. Use one consistent source / medium / campaign per channel.">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field field={{ name: "base", label: "Landing URL" }} value={base} onChange={(v) => setBase(String(v ?? ""))} />
        <Field field={{ name: "source", label: "utm_source" }} value={source} onChange={(v) => setSource(String(v ?? ""))} />
        <Field field={{ name: "medium", label: "utm_medium" }} value={medium} onChange={(v) => setMedium(String(v ?? ""))} />
        <Field field={{ name: "campaign", label: "utm_campaign" }} value={campaign} onChange={(v) => setCampaign(String(v ?? ""))} />
        <Field field={{ name: "content", label: "utm_content" }} value={content} onChange={(v) => setContent(String(v ?? ""))} />
        <Field field={{ name: "term", label: "utm_term" }} value={term} onChange={(v) => setTerm(String(v ?? ""))} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <code className="break-all rounded-lg border border-line bg-bone px-3 py-1.5 text-[12px] text-ink">
          {url}
        </code>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(url).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
          className="rounded-lg border border-line px-3 py-1.5 text-[12px] font-medium text-graphite"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </Panel>
  );
}

export function MarketingOps({ rows, productKey = "relay" }: { rows: Rows; productKey?: string }) {
  const router = useRouter();
  const [tab, setTab] = useState<string>("keywords");
  const [preparing, setPreparing] = useState(false);
  const [prepareMessage, setPrepareMessage] = useState<string | null>(null);

  async function prepareExperiment() {
    setPreparing(true);
    setPrepareMessage(null);
    try {
      const response = await fetch("/api/admin/growth/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product: productKey, kind: "experiment" }),
      });
      const json = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (response.ok && json.ok) {
        setPrepareMessage("Draft experiment prepared. Review it and approve before it runs.");
        router.refresh();
      } else {
        setPrepareMessage(json.error ?? "Could not prepare a draft. Check the AI provider.");
      }
    } finally {
      setPreparing(false);
    }
  }

  const tabs = [
    { id: "keywords", label: "Keywords" },
    { id: "experiments", label: "Experiments" },
    { id: "visibility", label: "AI visibility" },
    { id: "calendar", label: "Calendar" },
    { id: "utm", label: "UTM builder" },
    { id: "report", label: "Portfolio report" },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Marketing sections">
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

      {prepareMessage && <p className="text-[12px] text-graphite">{prepareMessage}</p>}

      {tab === "keywords" && (
        <EntitySection section={SECTIONS[0]} rows={rows.marketing_keywords} productKey={productKey} />
      )}
      {tab === "experiments" && (
        <EntitySection
          section={SECTIONS[1]}
          rows={rows.marketing_experiments}
          productKey={productKey}
          action={
            <button
              type="button"
              onClick={prepareExperiment}
              disabled={preparing}
              className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {preparing ? "Preparing…" : "Prepare with AI"}
            </button>
          }
        />
      )}
      {tab === "visibility" && (
        <EntitySection section={SECTIONS[2]} rows={rows.marketing_observations} productKey={productKey} />
      )}
      {tab === "calendar" && (
        <EntitySection section={SECTIONS[3]} rows={rows.marketing_calendar} productKey={productKey} />
      )}
      {tab === "utm" && <UtmBuilder />}
      {tab === "report" && (
        <Panel title="Portfolio report" subtitle="Measured funnel plus recorded experiments and observations. Nothing is projected.">
          <ul className="space-y-2 text-[13px] text-graphite">
            <li>
              <a className="font-medium text-ink underline" href={`/api/admin/marketing/report?range=30&product=${productKey}`}>
                Export 30-day portfolio report (Markdown)
              </a>
            </li>
            <li>
              <a className="font-medium text-ink underline" href={`/api/growth/report?range=30&format=csv&product=${productKey}`}>
                Export 30-day growth CSV
              </a>
            </li>
            <li>
              <a className="font-medium text-ink underline" href={`/api/growth/report?range=90&format=markdown&product=${productKey}`}>
                Export 90-day growth report
              </a>
            </li>
          </ul>
          <p className="mt-3 text-[12px] leading-relaxed text-stone">
            The report states its date range, baseline and data limitations. Empty sections say
            &quot;none recorded yet&quot; rather than implying zero performance.
          </p>
        </Panel>
      )}
    </div>
  );
}
