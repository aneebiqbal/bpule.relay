'use client'

import { useState } from 'react'
import { ArrowRight, Check, Plus, RotateCcw } from 'lucide-react'
import { cn } from 'cn'

interface Section {
  key: string
  label: string
  completeness: number
  strengths: string[]
  missing: string[]
  suggestion: string
  reason: string
  approvalStatus: string
}

interface Dossier {
  title: string
  overview: string
  skills: string[]
  employment: unknown[]
  portfolio: unknown[]
  sources: Array<{ kind: string; detail: string; verified: boolean }>
  positioning: Record<string, unknown>
  communication: Record<string, unknown>
  missing: string[]
  overall: number
  sections: Section[]
  targetedQuestions: string[]
}

interface Variant {
  id: string
  title: string | null
  overview: string | null
  skills: string[]
  rate: number | null
  positioning: string | null
  proposalStyle: string | null
  appliedAt: string | null
  createdAt: string
}

interface Suggestion {
  title: string
  hypothesis: string
  demand: Array<{ key: string; count: number }>
  evidence: string[]
  missing: string[]
}

interface VariantMetric {
  variantId: string | null
  label: string
  applications: number
  replies: number
  interviews: number
  wins: number
  connects: number
  replyRate: number | null
  observationDays: number
  sampleAdequate: boolean
}

interface Props {
  profileId: string
  profileName: string
  dossier: Dossier
  variants: Variant[]
  suggestions: Suggestion[]
  market: Record<string, Array<{ key: string; count: number }>>
  variantMetrics: VariantMetric[]
}

export function ProfileWorkspace({ profileId, profileName, dossier: initial, variants, suggestions, market, variantMetrics }: Props) {
  const [dossier, setDossier] = useState<Dossier>(initial)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [variantList, setVariantList] = useState<Variant[]>(variants)

  async function saveDossier() {
    setSaving(true)
    setMessage(null)
    try {
      const res = await fetch(`/api/upwork-os/profiles/${profileId}/dossier`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: dossier.title,
          overview: dossier.overview,
          skills: dossier.skills,
          positioning: dossier.positioning,
          communication: dossier.communication,
          // Preserve derived and user-provided evidence; saving the editable
          // fields must never wipe employment, portfolio or sources.
          employment: dossier.employment ?? [],
          portfolio: dossier.portfolio ?? [],
          sources: dossier.sources ?? [],
          missing: dossier.missing,
          reviewStatus: 'in_review',
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Could not save the dossier.')
      setMessage('Dossier version saved. It stays in review until approved.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save the dossier.')
    } finally {
      setSaving(false)
    }
  }

  async function saveVariant() {
    setSaving(true)
    setMessage(null)
    try {
      const res = await fetch(`/api/upwork-os/profiles/${profileId}/variants`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: dossier.title,
          overview: dossier.overview,
          skills: dossier.skills,
          positioning: (dossier.positioning.idealProject as string) ?? null,
          proposalStyle: (dossier.communication.technicalDepth as string) ?? null,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Could not save the variant.')
      // The API returns the stored row (snake_case); the workspace reads the
      // same camelCase shape as the server-rendered list, or a new variant
      // renders "Invalid Date".
      const row = data.variant ?? {}
      setVariantList((list) => [{
        id: row.id,
        title: row.title ?? null,
        overview: row.overview ?? null,
        skills: Array.isArray(row.skills) ? row.skills : [],
        rate: row.rate ?? null,
        positioning: row.positioning ?? null,
        proposalStyle: row.proposal_style ?? null,
        appliedAt: row.applied_at ?? null,
        createdAt: row.created_at,
      }, ...list])
      setMessage('Variant saved. It is reviewable and can be tied to a submission.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save the variant.')
    } finally {
      setSaving(false)
    }
  }

  async function markApplied(variantId: string) {
    setMessage(null)
    try {
      const res = await fetch(`/api/upwork-os/profiles/${profileId}/variants/${variantId}`, { method: 'POST' })
      if (!res.ok) throw new Error('Could not record the application.')
      setVariantList((list) => list.map((v) => (v.id === variantId ? { ...v, appliedAt: new Date().toISOString() } : v)))
      setMessage('Recorded as applied on Upwork. Only a human can do this.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not record the application.')
    }
  }

  return (
    <div className="space-y-5">
      {message ? (
        <div role="status" className="rounded-xl bg-ops-cobalt/5 px-4 py-3 text-[13px] text-ops-cobalt ring-1 ring-ops-cobalt/20">{message}</div>
      ) : null}

      <section className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
        <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[13px] font-medium text-ops-ink">Profile readiness</h2>
            <span className="font-mono text-[15px] tabular-nums text-ops-ink">{dossier.overall}/100</span>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {dossier.sections.map((section) => (
              <div key={section.key} className="space-y-1">
                <div className="flex items-baseline justify-between gap-2 text-[12px]">
                  <span className="text-ops-graphite">{section.label}</span>
                  <span className="tabular-nums text-ops-ink">{section.completeness}%</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-ops-surface ring-1 ring-ops-line">
                  <div
                    className={cn('h-full rounded-full', section.completeness >= 80 ? 'bg-ops-success' : section.completeness >= 50 ? 'bg-ops-warning' : 'bg-ops-stone')}
                    style={{ width: `${Math.max(section.completeness, section.completeness > 0 ? 6 : 0)}%` }}
                  />
                </div>
                {section.missing.length > 0 ? <p className="text-[11px] text-ops-warning">{section.missing[0]}</p> : null}
              </div>
            ))}
          </div>
          {dossier.targetedQuestions.length > 0 && (
            <div className="mt-4 border-t border-ops-line pt-3">
              <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Targeted questions</p>
              <ul className="mt-2 space-y-1 text-[12px] text-ops-graphite">
                {dossier.targetedQuestions.map((question) => <li key={question}>· {question}</li>)}
              </ul>
            </div>
          )}
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
          <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
            <h2 className="text-[13px] font-medium text-ops-ink">Edit the dossier</h2>
            <div className="mt-3 space-y-3">
              <Field label="Professional title">
                <input
                  value={dossier.title}
                  onChange={(e) => setDossier({ ...dossier, title: e.target.value })}
                  className="mt-1 w-full rounded-xl bg-ops-surface px-3 py-2 text-[13px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                />
              </Field>
              <Field label="Overview and positioning">
                <textarea
                  value={dossier.overview}
                  onChange={(e) => setDossier({ ...dossier, overview: e.target.value })}
                  rows={4}
                  className="mt-1 w-full resize-y rounded-xl bg-ops-surface px-3 py-2 text-[13px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                />
              </Field>
              <Field label="Skills (comma separated)">
                <input
                  value={dossier.skills.join(', ')}
                  onChange={(e) => setDossier({ ...dossier, skills: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })}
                  className="mt-1 w-full rounded-xl bg-ops-surface px-3 py-2 text-[13px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                />
              </Field>
              <Field label="Preferred industries">
                <input
                  value={((dossier.positioning.preferredIndustries as string[]) ?? []).join(', ')}
                  onChange={(e) => setDossier({ ...dossier, positioning: { ...dossier.positioning, preferredIndustries: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) } })}
                  className="mt-1 w-full rounded-xl bg-ops-surface px-3 py-2 text-[13px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                />
              </Field>
              <Field label="Strongest differentiators">
                <input
                  value={((dossier.positioning.differentiators as string[]) ?? []).join(', ')}
                  onChange={(e) => setDossier({ ...dossier, positioning: { ...dossier.positioning, differentiators: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) } })}
                  className="mt-1 w-full rounded-xl bg-ops-surface px-3 py-2 text-[13px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                />
              </Field>
              <Field label="Education (comma separated)">
                <input
                  value={((dossier.positioning.education as string[]) ?? []).join(', ')}
                  onChange={(e) => setDossier({ ...dossier, positioning: { ...dossier.positioning, education: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) } })}
                  className="mt-1 w-full rounded-xl bg-ops-surface px-3 py-2 text-[13px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                />
              </Field>
              <div className="flex items-center justify-between rounded-xl bg-ops-surface px-3 py-2.5 ring-1 ring-ops-line">
                <span className="text-[12px] text-ops-ink">Professional photo is uploaded and current</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={dossier.positioning.photoReady === true}
                  onClick={() => setDossier({ ...dossier, positioning: { ...dossier.positioning, photoReady: dossier.positioning.photoReady !== true } })}
                  className={cn('relative h-5 w-9 rounded-full transition-colors', dossier.positioning.photoReady === true ? 'bg-ops-success' : 'bg-ops-line')}
                >
                  <span className={cn('absolute top-0.5 size-4 rounded-full bg-ops-surface transition-transform', dossier.positioning.photoReady === true ? 'translate-x-4' : 'translate-x-0.5')} />
                </button>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setDossier(initial)}
                className="inline-flex items-center gap-1.5 rounded-full bg-ops-surface px-3.5 py-2 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line hover:bg-ops-surface-2"
              >
                <RotateCcw className="size-3.5" aria-hidden /> Reset
              </button>
              <button
                type="button"
                onClick={() => void saveDossier()}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-full bg-ops-ink px-4 py-2 text-[12px] font-medium text-ops-surface transition-transform active:scale-[0.98] disabled:opacity-60"
              >
                <Check className="size-3.5" aria-hidden /> Save dossier version
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-4">
          <div className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
            <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
              <h2 className="text-[13px] font-medium text-ops-ink">Suggested positioning</h2>
              <p className="mt-1 text-[11px] text-ops-stone">Observed captured demand, not Upwork search volume.</p>
              {suggestions.length === 0 ? (
                <p className="mt-3 text-[12px] text-ops-graphite">No evidence-backed title change to suggest yet. Add verified experience or capture more demand.</p>
              ) : (
                <ul className="mt-3 space-y-3">
                  {suggestions.map((suggestion) => (
                    <li key={suggestion.title} className="rounded-xl bg-ops-surface px-3.5 py-3 ring-1 ring-ops-line">
                      <p className="text-[13px] font-medium text-ops-ink">{suggestion.title}</p>
                      <p className="mt-1 text-[11px] text-ops-graphite">{suggestion.hypothesis}</p>
                      {suggestion.evidence.length > 0 && <p className="mt-1 text-[11px] text-ops-success">Evidence: {suggestion.evidence[0]}</p>}
                      <button
                        type="button"
                        onClick={() => setDossier({ ...dossier, title: suggestion.title })}
                        className="mt-2 inline-flex items-center gap-1 rounded-full bg-ops-surface-2 px-2.5 py-1 text-[11px] font-medium text-ops-ink ring-1 ring-ops-line hover:text-ops-cobalt"
                      >
                        Use this title <ArrowRight className="size-3" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
            <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-[13px] font-medium text-ops-ink">Variants</h2>
                <button
                  type="button"
                  onClick={() => void saveVariant()}
                  disabled={saving}
                  className="inline-flex items-center gap-1 rounded-full bg-ops-surface px-2.5 py-1 text-[11px] font-medium text-ops-ink ring-1 ring-ops-line hover:text-ops-cobalt disabled:opacity-60"
                >
                  <Plus className="size-3" aria-hidden /> Save current as variant
                </button>
              </div>
              {variantList.length === 0 ? (
                <p className="mt-3 text-[12px] text-ops-graphite">No variants yet. Save one before changing the live profile.</p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {variantList.map((variant) => (
                    <li key={variant.id} className="rounded-xl bg-ops-surface px-3.5 py-3 ring-1 ring-ops-line">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-[12px] font-medium text-ops-ink">{variant.title}</p>
                          <p className="mt-0.5 text-[11px] text-ops-stone">
                            {new Date(variant.createdAt).toLocaleDateString()}
                            {variant.appliedAt ? ` · applied ${new Date(variant.appliedAt).toLocaleDateString()}` : ' · not applied'}
                          </p>
                        </div>
                        {!variant.appliedAt && (
                          <button
                            type="button"
                            onClick={() => void markApplied(variant.id)}
                            className="shrink-0 rounded-full bg-ops-surface-2 px-2.5 py-1 text-[11px] font-medium text-ops-ink ring-1 ring-ops-line hover:text-ops-success"
                          >
                            Mark applied
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
        <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
          <h2 className="text-[13px] font-medium text-ops-ink">Performance by profile version</h2>
          <p className="mt-1 text-[11px] text-ops-stone">Correlated observations, not proof a title caused a change. Job quality, proposal quality and sample size matter.</p>
          {variantMetrics.length === 0 ? (
            <p className="mt-3 text-[12px] text-ops-graphite">No confirmed submissions for this profile yet.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {variantMetrics.map((row) => (
                <li key={row.label} className="rounded-xl bg-ops-surface px-3.5 py-3 ring-1 ring-ops-line">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[12px] font-medium text-ops-ink">{row.label}</p>
                    <span className="text-[11px] text-ops-stone">{row.observationDays}d observed</span>
                  </div>
                  <p className="mt-1 text-[12px] text-ops-graphite">
                    {row.applications} application(s) · {row.replies} replies · {row.interviews} interviews · {row.wins} wins · {row.connects} Connects
                    {row.sampleAdequate ? ` · ${row.replyRate}% reply rate` : ' · sample too small'}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
        <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
          <h2 className="text-[13px] font-medium text-ops-ink">Market demand for {profileName}</h2>
          <p className="mt-1 text-[11px] text-ops-stone">Captured job requirements in the last 30 days.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {(market.skill ?? []).slice(0, 8).map((row) => (
              <div key={row.key} className="space-y-1">
                <div className="flex items-baseline justify-between text-[12px]">
                  <span className="text-ops-graphite">{row.key}</span>
                  <span className="tabular-nums text-ops-ink">{row.count}</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-ops-surface ring-1 ring-ops-line">
                  <div className="h-full rounded-full bg-ops-accent" style={{ width: `${Math.min(100, row.count * 12)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">{label}</span>
      {children}
    </label>
  )
}
