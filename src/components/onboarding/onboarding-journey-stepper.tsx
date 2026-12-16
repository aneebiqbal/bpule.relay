"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { cn } from "cn";
import type {
  JourneyState,
  JourneyStepState,
  OnboardingJourney,
  OnboardingJourneyPayload,
} from "@/lib/onboarding/journey";

const STATUS_CHIP: Record<JourneyStepState["status"], string> = {
  pending: "bg-ops-surface text-ops-graphite ring-ops-line",
  in_progress: "bg-ops-cobalt/10 text-ops-cobalt ring-ops-cobalt/20",
  complete: "bg-ops-success/10 text-ops-success ring-ops-success/20",
  skipped: "bg-ops-surface text-ops-stone ring-ops-line",
};

const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

function withStatus(payload: OnboardingJourneyPayload, journey: OnboardingJourney, stepKey: string, status: JourneyStepState["status"]): OnboardingJourneyPayload {
  const journeys = payload.journeys.map((entry) => {
    if (entry.key !== journey) return entry;
    const steps = entry.steps.map((step) => (step.key === stepKey ? { ...step, status } : step));
    return {
      ...entry,
      steps,
      complete: steps.filter((step) => step.status === "complete").length,
      nextStepKey: steps.find((step) => step.status !== "complete" && step.status !== "skipped")?.key ?? null,
    };
  });
  return {
    ...payload,
    journeys,
    complete: journeys.reduce((sum, entry) => sum + entry.complete, 0),
  };
}

export function OnboardingJourneyStepper() {
  const [payload, setPayload] = useState<OnboardingJourneyPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<OnboardingJourney>("employee");
  const [busy, setBusy] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    let alive = true;
    fetch("/api/onboarding/journey", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("load failed");
        return response.json() as Promise<OnboardingJourneyPayload>;
      })
      .then((data) => {
        if (!alive) return;
        setPayload(data);
        setError(null);
      })
      .catch(() => {
        if (alive) setError("Could not load your setup journey.");
      });
    return () => {
      alive = false;
    };
  }, []);

  const journey: JourneyState | null = useMemo(
    () => payload?.journeys.find((entry) => entry.key === active) ?? null,
    [payload, active],
  );

  async function mark(step: JourneyStepState, status: JourneyStepState["status"]) {
    if (!payload || busy) return;
    const key = `${active}:${step.key}`;
    setBusy(key);
    setError(null);
    try {
      const response = await fetch("/api/onboarding/journey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ journey: active, stepKey: step.key, status }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        setError(data?.error ?? "Could not save the onboarding step.");
        return;
      }
      setPayload(withStatus(payload, active, step.key, status));
    } catch {
      setError("Could not save the onboarding step.");
    } finally {
      setBusy(null);
    }
  }

  const pct = payload && payload.total > 0 ? payload.complete / payload.total : 0;
  const nextStep = journey?.steps.find((step) => step.key === journey.nextStepKey) ?? null;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-24 sm:px-6 sm:py-32">
      <header
        className={cn(
          "transition-all duration-700 [transition-timing-function:var(--ease)]",
          mounted ? "translate-y-0 opacity-100" : "translate-y-4 opacity-0",
        )}
        style={{ ["--ease" as string]: EASE }}
      >
        <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-ops-stone">Relay / Setup</p>
        <h1 className="mt-1.5 text-[26px] font-medium leading-tight tracking-[-0.02em] text-ops-ink sm:text-[30px]">
          Setup journey
        </h1>
        <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-ops-graphite">
          Every step links to the canonical surface that performs it. Completion is stored against your
          account, so a reload never loses your place.
        </p>
      </header>

      <div
        className={cn(
          "mt-6 transition-all duration-700 [transition-timing-function:var(--ease)]",
          mounted ? "translate-y-0 opacity-100" : "translate-y-4 opacity-0",
        )}
        style={{ ["--ease" as string]: EASE, transitionDelay: "80ms" }}
      >
        <div className="rounded-[2rem] bg-ops-surface p-1.5 ring-1 ring-ops-line">
          <div className="rounded-[calc(2rem-0.375rem)] bg-ops-surface-2 px-5 py-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-ops-stone">Overall progress</p>
                <p className="mt-1 text-[22px] font-medium tabular-nums text-ops-ink">
                  {payload ? `${payload.complete} of ${payload.total}` : "…"}
                  <span className="ml-1 text-[13px] font-normal text-ops-graphite">complete</span>
                </p>
              </div>
              <div className="flex gap-4">
                {payload?.journeys.map((entry) => (
                  <div key={entry.key} className="text-right">
                    <p className="text-[10px] uppercase tracking-[0.12em] text-ops-stone">{entry.key}</p>
                    <p className="mt-0.5 text-[13px] tabular-nums text-ops-graphite">
                      {entry.complete}/{entry.total}
                    </p>
                  </div>
                ))}
              </div>
            </div>
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-ops-ink/5" aria-hidden="true">
              <div
                className="h-full origin-left rounded-full bg-ops-accent transition-transform duration-700 [transition-timing-function:var(--ease)]"
                style={{ transform: `scaleX(${pct})`, ["--ease" as string]: EASE }}
              />
            </div>
          </div>
        </div>
      </div>

      {error ? (
        <p className="auth-inline-alert mt-4" role="alert">
          {error}
        </p>
      ) : null}

      {nextStep ? (
        <div className="mt-4 rounded-2xl bg-ops-accent/10 p-1.5 ring-1 ring-ops-accent/20">
          <div className="flex flex-col gap-3 rounded-[calc(1.5rem-0.375rem)] bg-ops-surface px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-ops-accent-ink">Recommended next action</p>
              <p className="mt-1 text-[14px] font-medium text-ops-ink">{nextStep.label}</p>
              <p className="mt-0.5 text-[12px] text-ops-graphite">{nextStep.state}</p>
            </div>
            <Link
              href={nextStep.action.href}
              className="group inline-flex shrink-0 items-center justify-between gap-3 rounded-full bg-ops-ink px-4 py-2 text-[13px] font-medium text-ops-surface transition-transform duration-300 [transition-timing-function:var(--ease)] active:scale-[0.98]"
              style={{ ["--ease" as string]: EASE }}
            >
              <span>{nextStep.action.cta}</span>
              <span className="grid h-6 w-6 place-items-center rounded-full bg-ops-surface/15 text-[12px] transition-transform duration-300 group-hover:translate-x-0.5">
                -&gt;
              </span>
            </Link>
          </div>
        </div>
      ) : null}

      <div className="mt-6 flex gap-1.5 rounded-full bg-ops-surface p-1 ring-1 ring-ops-line">
        {payload?.journeys.map((entry) => (
          <button
            key={entry.key}
            type="button"
            onClick={() => setActive(entry.key)}
            aria-pressed={active === entry.key}
            className={cn(
              "flex-1 rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors duration-300 [transition-timing-function:var(--ease)]",
              active === entry.key ? "bg-ops-ink text-ops-surface" : "text-ops-graphite hover:text-ops-ink",
            )}
            style={{ ["--ease" as string]: EASE }}
          >
            {entry.label}
            <span className="ml-1.5 tabular-nums opacity-70">
              {entry.complete}/{entry.total}
            </span>
          </button>
        ))}
      </div>

      <ol className="mt-4 space-y-3">
        {journey?.steps.map((step, index) => {
          const complete = step.status === "complete";
          const isBusy = busy === `${active}:${step.key}`;
          return (
            <li
              key={step.key}
              className={cn(
                "transition-all duration-700 [transition-timing-function:var(--ease)]",
                mounted ? "translate-y-0 opacity-100" : "translate-y-4 opacity-0",
              )}
              style={{ ["--ease" as string]: EASE, transitionDelay: `${120 + index * 60}ms` }}
            >
              <div className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
                <div
                  className={cn(
                    "flex flex-col gap-4 rounded-[calc(1.5rem-0.375rem)] bg-ops-surface-2 px-4 py-3 transition-colors duration-300 sm:flex-row sm:items-start sm:justify-between",
                    complete && "opacity-80",
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span
                      className={cn(
                        "mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full text-[11px] font-medium ring-1 transition-colors duration-300",
                        complete
                          ? "bg-ops-success/10 text-ops-success ring-ops-success/20"
                          : "bg-ops-surface text-ops-graphite ring-ops-line",
                      )}
                      aria-hidden="true"
                    >
                      {complete ? "✓" : step.position}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-[14px] font-medium text-ops-ink">{step.label}</p>
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.1em] ring-1",
                            STATUS_CHIP[step.status],
                          )}
                        >
                          {step.status.replace("_", " ")}
                        </span>
                      </div>
                      <p className="mt-1 text-[12px] leading-relaxed text-ops-graphite">{step.description}</p>
                      <p className="mt-1.5 text-[12px] text-ops-ink">
                        <span className="text-ops-stone">Current state:</span> {step.state}
                      </p>
                      {step.hint ? (
                        <p className="mt-1 text-[11px] text-ops-warning">{step.hint}</p>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col gap-2 sm:items-end">
                    <Link
                      href={step.action.href}
                      className="group inline-flex items-center justify-between gap-3 rounded-full bg-ops-surface px-3.5 py-1.5 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line transition-all duration-300 [transition-timing-function:var(--ease)] hover:ring-ops-ink/20 active:scale-[0.98]"
                      style={{ ["--ease" as string]: EASE }}
                    >
                      <span>{step.action.cta}</span>
                      <span className="grid h-6 w-6 place-items-center rounded-full bg-ops-ink/5 text-[11px] transition-transform duration-300 group-hover:translate-x-0.5">
                        -&gt;
                      </span>
                    </Link>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => mark(step, complete ? "pending" : "complete")}
                        className={cn(
                          "rounded-full px-3 py-1 text-[11px] font-medium ring-1 transition-all duration-300 [transition-timing-function:var(--ease)] active:scale-[0.98] disabled:opacity-50",
                          complete
                            ? "bg-ops-success/10 text-ops-success ring-ops-success/20"
                            : "bg-ops-surface text-ops-graphite ring-ops-line hover:text-ops-ink",
                        )}
                        style={{ ["--ease" as string]: EASE }}
                      >
                        {isBusy ? "Saving…" : complete ? "Completed · undo" : "Mark complete"}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy || step.status === "skipped"}
                        onClick={() => mark(step, step.status === "skipped" ? "pending" : "skipped")}
                        className="rounded-full bg-ops-surface px-3 py-1 text-[11px] font-medium text-ops-stone ring-1 ring-ops-line transition-colors duration-300 hover:text-ops-ink active:scale-[0.98] disabled:opacity-50"
                      >
                        Skip
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      {!payload && !error ? (
        <p className="mt-6 text-center text-[12px] text-ops-stone">Loading your journey…</p>
      ) : null}
    </div>
  );
}
