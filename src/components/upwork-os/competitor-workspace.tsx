'use client'

import { useMemo, useState } from 'react'
import { Plus, ShieldCheck } from 'lucide-react'
import { cn } from 'cn'
import { compareCompetitor, type AssignedProfileFacts, type CompetitorCapture, type CompetitorComparison } from '@/lib/upwork-os/competitor'
import type { CompetitorResearchRow } from '@/lib/upwork-os/competitor-service'

export interface CompetitorProfileFacts extends AssignedProfileFacts {
  profileId: string
}

interface Props {
  profiles: CompetitorProfileFacts[]
  research: CompetitorResearchRow[]
}

const EMPTY_FORM = {
  competitorName: '',
  profileUrl: '',
  positioning: '',
  services: '',
  publicPricing: '',
  portfolioObservations: '',
  catalogObservations: '',
  evidence: '',
}

export function CompetitorWorkspace({ profiles, research }: Props) {
  const [form, setForm] = useState(EMPTY_FORM)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [selectedProfileId, setSelectedProfileId] = useState(profiles[0]?.profileId ?? '')
  const [selectedResearchId, setSelectedResearchId] = useState(research[0]?.id ?? '')

  const selectedProfile = profiles.find((profile) => profile.profileId === selectedProfileId) ?? profiles[0] ?? null
  const selectedResearch = research.find((row) => row.id === selectedResearchId) ?? research[0] ?? null

  const comparison: CompetitorComparison | null = useMemo(() => {
    if (!selectedProfile || !selectedResearch) return null
    const capture: CompetitorCapture = {
      competitorName: selectedResearch.competitorName,
      profileUrl: selectedResearch.profileUrl,
      positioning: selectedResearch.positioning,
      services: selectedResearch.services,
      publicPricing: selectedResearch.publicPricing,
      portfolioObservations: selectedResearch.portfolioObservations,
      catalogObservations: selectedResearch.catalogObservations,
      evidence: selectedResearch.evidence,
      researchDate: selectedResearch.researchDate,
    }
    return compareCompetitor(capture, selectedProfile)
  }, [selectedProfile, selectedResearch])

  async function capture() {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/upwork-os/competitors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: selectedProfile?.profileId ?? null,
          competitorName: form.competitorName,
          profileUrl: form.profileUrl || null,
          positioning: form.positioning || null,
          services: form.services.split(',').map((value) => value.trim()).filter(Boolean),
          publicPricing: form.publicPricing.split(',').map((value) => value.trim()).filter(Boolean),
          portfolioObservations: form.portfolioObservations || null,
          catalogObservations: form.catalogObservations || null,
          evidence: form.evidence || null,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Could not record the research.')
      setForm(EMPTY_FORM)
      setNotice(`${form.competitorName} recorded. Only public facts you are permitted to use belong here.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record the research.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
      <section className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
        <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
          <h2 className="text-[12px] font-medium text-ops-ink">Capture public research</h2>
          <p className="mt-1 text-[11px] leading-relaxed text-ops-graphite">
            Record a competitor&apos;s public profile facts with the evidence you saw them on. Relay never scrapes, never copies their description and never implies an equivalent engagement.
          </p>
          <div className="mt-3 space-y-2">
            <Field label="Competitor name">
              <input value={form.competitorName} onChange={(event) => setForm({ ...form, competitorName: event.target.value })} className={INPUT} placeholder="Competitor or agency" />
            </Field>
            <Field label="Profile URL">
              <input value={form.profileUrl} onChange={(event) => setForm({ ...form, profileUrl: event.target.value })} className={INPUT} placeholder="https://www.upwork.com/…" />
            </Field>
            <Field label="Positioning">
              <input value={form.positioning} onChange={(event) => setForm({ ...form, positioning: event.target.value })} className={INPUT} placeholder="How they describe themselves" />
            </Field>
            <Field label="Services (comma separated)">
              <input value={form.services} onChange={(event) => setForm({ ...form, services: event.target.value })} className={INPUT} placeholder="Shopify, CRO, email" />
            </Field>
            <Field label="Public pricing (comma separated)">
              <input value={form.publicPricing} onChange={(event) => setForm({ ...form, publicPricing: event.target.value })} className={INPUT} placeholder="$80/hr, $3k/mo" />
            </Field>
            <Field label="Portfolio observations">
              <textarea value={form.portfolioObservations} onChange={(event) => setForm({ ...form, portfolioObservations: event.target.value })} rows={3} className={INPUT} placeholder="What their public portfolio shows" />
            </Field>
            <Field label="Catalog observations">
              <textarea value={form.catalogObservations} onChange={(event) => setForm({ ...form, catalogObservations: event.target.value })} rows={2} className={INPUT} placeholder="Packages, pricing, positioning" />
            </Field>
            <Field label="Supporting evidence">
              <textarea value={form.evidence} onChange={(event) => setForm({ ...form, evidence: event.target.value })} rows={2} className={INPUT} placeholder="Where you saw it and when" />
            </Field>
          </div>
          {error && <p role="alert" className="mt-3 text-[12px] text-ops-danger">{error}</p>}
          {notice && <p role="status" className="mt-3 text-[12px] text-ops-success">{notice}</p>}
          <button
            type="button"
            disabled={busy || !form.competitorName.trim()}
            onClick={capture}
            className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-ops-ink px-3 py-2 text-[12px] font-medium text-ops-surface transition-transform active:scale-[0.98] disabled:opacity-50"
          >
            <Plus className="size-3.5" aria-hidden />
            Record research
          </button>
        </div>
      </section>

      <section className="space-y-4">
        <div className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
          <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-[12px] font-medium text-ops-ink">Compare with your profile</h2>
              <div className="flex flex-wrap gap-2">
                <select value={selectedProfile?.profileId ?? ''} onChange={(event) => setSelectedProfileId(event.target.value)} className="rounded-md border border-ops-line bg-ops-surface px-2 py-1 text-[11px] text-ops-ink" aria-label="Assigned profile">
                  {profiles.map((profile) => <option key={profile.profileId} value={profile.profileId}>{profile.name}</option>)}
                </select>
                <select value={selectedResearch?.id ?? ''} onChange={(event) => setSelectedResearchId(event.target.value)} className="rounded-md border border-ops-line bg-ops-surface px-2 py-1 text-[11px] text-ops-ink" aria-label="Competitor research">
                  {research.map((row) => <option key={row.id} value={row.id}>{row.competitorName}</option>)}
                </select>
              </div>
            </div>

            {comparison ? (
              <div className="mt-4 space-y-4">
                <div className="flex flex-wrap gap-1.5">
                  {comparison.sharedServices.map((service) => (
                    <span key={service} className="rounded-full bg-ops-success/10 px-2 py-0.5 text-[10px] font-medium text-ops-success ring-1 ring-ops-success/20">{service}</span>
                  ))}
                  {comparison.competitorOnly.map((service) => (
                    <span key={service} className="rounded-full bg-ops-warning/10 px-2 py-0.5 text-[10px] font-medium text-ops-warning ring-1 ring-ops-warning/20">{service}</span>
                  ))}
                  {comparison.assignedOnly.map((service) => (
                    <span key={service} className="rounded-full bg-ops-cobalt/10 px-2 py-0.5 text-[10px] font-medium text-ops-cobalt ring-1 ring-ops-cobalt/20">{service}</span>
                  ))}
                </div>
                <ul className="space-y-2">
                  {comparison.recommendations.map((recommendation) => (
                    <li key={recommendation} className="flex items-start gap-2 text-[12px] leading-relaxed text-ops-graphite">
                      <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-ops-success" aria-hidden />
                      {recommendation}
                    </li>
                  ))}
                </ul>
                {comparison.evidenceGaps.length > 0 && (
                  <p className="rounded-lg bg-ops-warning/5 px-3 py-2 text-[11px] text-ops-warning ring-1 ring-ops-warning/20">
                    Evidence gaps: {comparison.evidenceGaps.join(', ')}. A gap is reported, never filled in.
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-3 text-[12px] text-ops-graphite">Record a competitor and choose a profile to compare against.</p>
            )}
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl bg-ops-surface ring-1 ring-ops-line">
          <table className="w-full text-left text-[12px]">
            <thead className="border-b border-ops-line text-[10px] uppercase tracking-wide text-ops-stone">
              <tr>
                <th className="px-4 py-2 font-medium">Competitor</th>
                <th className="px-4 py-2 font-medium">Positioning</th>
                <th className="px-4 py-2 font-medium">Services</th>
                <th className="px-4 py-2 font-medium">Pricing</th>
                <th className="px-4 py-2 font-medium">Researched</th>
              </tr>
            </thead>
            <tbody>
              {research.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-6 text-center text-ops-graphite">No competitor research recorded yet.</td></tr>
              )}
              {research.map((row) => (
                <tr key={row.id} className={cn('border-b border-ops-line/60 last:border-0', selectedResearch?.id === row.id && 'bg-ops-surface-2/60')}>
                  <td className="px-4 py-2 text-ops-ink">
                    {row.competitorName}
                    {row.profileUrl && <span className="block text-[10px] text-ops-stone">{row.profileUrl}</span>}
                  </td>
                  <td className="px-4 py-2 text-ops-graphite">{row.positioning ?? '—'}</td>
                  <td className="px-4 py-2 text-ops-graphite">{row.services.slice(0, 3).join(', ') || '—'}</td>
                  <td className="px-4 py-2 text-ops-graphite">{row.publicPricing.slice(0, 2).join('; ') || '—'}</td>
                  <td className="px-4 py-2 tabular-nums text-ops-stone">{new Date(row.researchDate).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}

const INPUT = 'mt-1 w-full rounded-md border border-ops-line bg-ops-surface px-2 py-1.5 text-[12px] text-ops-ink outline-none placeholder:text-ops-stone focus:border-ops-ink/30'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[10px] font-medium uppercase tracking-wide text-ops-stone">{label}</span>
      {children}
    </label>
  )
}
