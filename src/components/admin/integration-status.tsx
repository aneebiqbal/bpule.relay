"use client";

import { useState } from "react";
import { Panel, Pill } from "@/components/dashboard/kit";
import type { IntegrationVerification } from "@/lib/analytics/integrations";

function toneFor(row: IntegrationVerification): "success" | "warning" | "neutral" {
  if (!row.configured) return "neutral";
  if (row.reachable === false) return "warning";
  if (row.reachable === true) return "success";
  return "success";
}

function labelFor(row: IntegrationVerification): string {
  if (!row.configured) return "Not configured";
  if (row.reachable === false) return "Not reachable";
  if (row.reachable === true) return "Connected";
  return "Configured";
}

export function IntegrationStatus({ initial }: { initial: IntegrationVerification[] }) {
  const [rows, setRows] = useState(initial);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function check() {
    setChecking(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/growth/integrations");
      const json = (await response.json()) as { integrations?: IntegrationVerification[] };
      if (!response.ok || !json.integrations) throw new Error("Verification failed.");
      setRows(json.integrations);
    } catch {
      setError("Could not verify connections. The services may be unreachable from this environment.");
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="space-y-4">
      <Panel
        title="Connection status"
        subtitle="Configured means the value is present. Connected means the service answered a real check. Nothing is invented when an integration is absent."
        action={
          <button
            type="button"
            onClick={check}
            disabled={checking}
            className="rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:border-ink/20 disabled:opacity-50"
          >
            {checking ? "Checking…" : "Check connections"}
          </button>
        }
      >
        {error && <p className="mb-3 text-[12px] text-orange">{error}</p>}
        <div className="divide-y divide-line/60">
          {rows.map((row) => (
            <div key={row.key} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-ink">{row.name}</p>
                <p className="text-[12px] text-graphite">{row.purpose}</p>
                <p className="mt-1 font-mono text-[11px] text-stone">{row.env.join(" · ")}</p>
                <p className="mt-1 text-[11px] text-stone">{row.detail}</p>
              </div>
              <Pill tone={toneFor(row)}>{labelFor(row)}</Pill>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Setup guidance" subtitle="Each integration is opt-in. Follow the steps, then run Check connections.">
        <div className="grid gap-4 lg:grid-cols-2">
          {rows.map((row) => (
            <div key={row.key} className="rounded-lg border border-line bg-bone p-3">
              <p className="text-[13px] font-medium text-ink">{row.name}</p>
              <ol className="mt-2 list-decimal space-y-1 pl-4 text-[12px] leading-relaxed text-graphite">
                {row.setup.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}
