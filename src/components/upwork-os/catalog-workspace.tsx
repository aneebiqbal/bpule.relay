'use client'

import { useState } from 'react'
import { Check, ChevronDown, ChevronUp, Package, Plus, Send } from 'lucide-react'
import { cn } from 'cn'

interface Pack {
  name: string
  price: number
  deliveryDays: number
  revisions: number
  deliverables: string[]
}

interface Recommendation {
  key: string
  title: string
  description: string
  category: string
  skills: string[]
  tags: string[]
  packages: Pack[]
  clientRequirements: string[]
  faqs: Array<{ question: string; answer: string }>
  evidence: string[]
  coverBrief: string
  missing: string[]
  demand: Array<{ key: string; count: number }>
}

interface SavedProject {
  id: string
  profile_id: string
  source_key: string
  version: number
  title: string
  description: string
  category: string | null
  skills: unknown[]
  tags: unknown[]
  packages: unknown[]
  client_requirements: unknown[]
  faqs: unknown[]
  evidence: unknown[]
  cover_brief: string | null
  missing: unknown[]
  status: string
  applied_at: string | null
  created_at: string
}

interface Profile {
  profileId: string
  name: string
  recommendations: Recommendation[]
  saved: SavedProject[]
}

const STATUS_LABEL: Record<string, string> = { draft: 'Draft', in_review: 'In review', approved: 'Approved' }

export function CatalogWorkspace({ profiles }: { profiles: Profile[] }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ title: string; description: string; category: string } | null>(null)

  async function run(kind: string, fn: () => Promise<Response>) {
    if (busy) return
    setBusy(kind)
    setMessage(null)
    try {
      const res = await fn()
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'Could not save.')
      return data
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save.')
      return null
    } finally {
      setBusy(null)
    }
  }

  function startEdit(profileId: string, rec: Recommendation) {
    setEditing(`${profileId}:${rec.key}`)
    setDraft({ title: rec.title, description: rec.description, category: rec.category })
  }

  async function saveDraft(profileId: string, rec: Recommendation) {
    const data = await run('save', () => fetch('/api/upwork-os/catalog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profileId,
        sourceKey: rec.key,
        title: draft?.title ?? rec.title,
        description: draft?.description ?? rec.description,
        category: draft?.category ?? rec.category,
        skills: rec.skills,
        tags: rec.tags,
        packages: rec.packages,
        clientRequirements: rec.clientRequirements,
        faqs: rec.faqs,
        evidence: rec.evidence,
        coverBrief: rec.coverBrief,
        missing: rec.missing,
      }),
    }))
    if (data) {
      setMessage('Catalog draft saved as a new version. It is not published.')
      setEditing(null)
    }
  }

  async function decide(id: string, action: string, status?: string) {
    const data = await run('decide', () => fetch(`/api/upwork-os/catalog/${id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, status }),
    }))
    if (data) setMessage(action === 'apply' ? 'External apply date recorded by a human.' : 'Catalog review state updated.')
  }

  return (
    <div className="space-y-6">
      {message ? <div role="status" className="rounded-xl bg-ops-cobalt/5 px-4 py-3 text-[13px] text-ops-cobalt ring-1 ring-ops-cobalt/20">{message}</div> : null}

      {profiles.map((profile) => (
        <section key={profile.profileId} className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
          <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
            <h2 className="text-[14px] font-medium text-ops-ink">{profile.name}</h2>
            <p className="mt-1 text-[11px] text-ops-stone">
              {profile.recommendations.length} evidence-gated catalog proposal(s) · {profile.saved.length} saved draft(s)
            </p>

            {profile.recommendations.length === 0 ? (
              <p className="mt-3 text-[12px] text-ops-graphite">No catalog proposal yet — add verified proof for a demanded capability.</p>
            ) : (
              <div className="mt-4 grid gap-3 lg:grid-cols-2">
                {profile.recommendations.map((rec) => {
                  const key = `${profile.profileId}:${rec.key}`
                  const isEditing = editing === key
                  return (
                    <article key={rec.key} className="rounded-xl bg-ops-surface px-4 py-3.5 ring-1 ring-ops-line">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-ops-ink">{rec.title}</p>
                          <p className="mt-0.5 text-[11px] text-ops-stone">{rec.category}</p>
                        </div>
                        <button type="button" onClick={() => (isEditing ? setEditing(null) : startEdit(profile.profileId, rec))} className="shrink-0 rounded-full bg-ops-surface-2 px-2.5 py-1 text-[11px] font-medium text-ops-ink ring-1 ring-ops-line hover:text-ops-cobalt">
                          {isEditing ? <><ChevronUp className="size-3" aria-hidden /> Close</> : <><ChevronDown className="size-3" aria-hidden /> Edit</>}
                        </button>
                      </div>

                      {isEditing && draft ? (
                        <div className="mt-3 space-y-2">
                          <label className="block">
                            <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Title</span>
                            <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className="mt-1 w-full rounded-xl bg-ops-surface-2 px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line" />
                          </label>
                          <label className="block">
                            <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Description</span>
                            <textarea value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} rows={4} className="mt-1 w-full resize-y rounded-xl bg-ops-surface-2 px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line" />
                          </label>
                          <label className="block">
                            <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Category</span>
                            <input value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} className="mt-1 w-full rounded-xl bg-ops-surface-2 px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line" />
                          </label>
                          <button type="button" onClick={() => void saveDraft(profile.profileId, rec)} disabled={busy !== null} className="inline-flex items-center gap-1.5 rounded-full bg-ops-ink px-3.5 py-2 text-[12px] font-medium text-ops-surface disabled:opacity-60">
                            <Plus className="size-3.5" aria-hidden /> Save draft version
                          </button>
                        </div>
                      ) : (
                        <>
                          <p className="mt-2 text-[12px] leading-relaxed text-ops-graphite">{rec.description}</p>
                          <div className="mt-3 space-y-1.5">
                            {rec.packages.map((pack) => (
                              <div key={pack.name} className="flex items-center justify-between gap-3 rounded-lg bg-ops-surface-2 px-3 py-2 text-[12px]">
                                <span className="inline-flex items-center gap-1.5 text-ops-ink"><Package className="size-3" aria-hidden /> {pack.name}</span>
                                <span className="tabular-nums text-ops-graphite">${pack.price} · {pack.deliveryDays}d · {pack.revisions} revision(s)</span>
                              </div>
                            ))}
                          </div>
                          {rec.missing.length > 0 && (
                            <p className="mt-2 text-[11px] text-ops-warning">Missing evidence: {rec.missing.join(', ')}</p>
                          )}
                          {!isEditing && (
                            <button type="button" onClick={() => startEdit(profile.profileId, rec)} className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-ops-surface-2 px-3 py-1.5 text-[11px] font-medium text-ops-ink ring-1 ring-ops-line hover:text-ops-cobalt">
                              <Plus className="size-3" aria-hidden /> Prepare draft
                            </button>
                          )}
                        </>
                      )}
                    </article>
                  )
                })}
              </div>
            )}

            {profile.saved.length > 0 && (
              <div className="mt-4 border-t border-ops-line pt-3">
                <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Saved drafts</p>
                <ul className="mt-2 space-y-2">
                  {profile.saved.map((row) => (
                    <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-ops-surface px-3.5 py-3 ring-1 ring-ops-line">
                      <div className="min-w-0">
                        <p className="text-[12px] font-medium text-ops-ink">{row.title} <span className="text-ops-stone">v{row.version}</span></p>
                        <p className="mt-0.5 text-[11px] text-ops-stone">
                          <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-medium ring-1', row.status === 'approved' ? 'bg-ops-success/10 text-ops-success ring-ops-success/20' : 'bg-ops-surface-2 text-ops-stone ring-ops-line')}>
                            {STATUS_LABEL[row.status] ?? row.status}
                          </span>
                          {row.applied_at ? ` · applied ${new Date(row.applied_at).toLocaleDateString()}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {row.status !== 'approved' && (
                          <button type="button" onClick={() => void decide(row.id, 'status', 'in_review')} disabled={busy != null} className="rounded-full bg-ops-surface-2 px-2.5 py-1 text-[11px] font-medium text-ops-ink ring-1 ring-ops-line hover:text-ops-cobalt disabled:opacity-60">Submit for review</button>
                        )}
                        <button type="button" onClick={() => void decide(row.id, 'status', 'approved')} disabled={busy != null} className="inline-flex items-center gap-1 rounded-full bg-ops-surface-2 px-2.5 py-1 text-[11px] font-medium text-ops-ink ring-1 ring-ops-line hover:text-ops-success disabled:opacity-60">
                          <Check className="size-3" aria-hidden /> Approve
                        </button>
                        <button type="button" onClick={() => void decide(row.id, 'apply')} disabled={busy != null} className="inline-flex items-center gap-1 rounded-full bg-ops-surface-2 px-2.5 py-1 text-[11px] font-medium text-ops-ink ring-1 ring-ops-line hover:text-ops-cobalt disabled:opacity-60">
                          <Send className="size-3" aria-hidden /> Mark applied
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </section>
      ))}
    </div>
  )
}
