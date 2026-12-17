'use client'

/**
 * Rep Home — Profile 360 optimization.
 *
 * Every assigned improvement appears here without any channel selection: the
 * work belongs to the profile, not to a lane. AI suggestions are labelled as
 * suggestions and APPLIED is always an explicit human confirmation.
 */
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight, Check, RotateCcw, Send, Sparkles } from 'lucide-react'
import type { OptimizationItemRow, OptimizationStatus } from '@/lib/operations/profile-optimization'
import { OpsChip, OpsEmpty, OpsPanel, type OpsTone } from '@/components/ops/kit'

const STATUS_TONE: Record<OptimizationStatus, OpsTone> = {
  ASSIGNED: 'neutral',
  IN_PROGRESS: 'accent',
  PREPARED: 'accent',
  REVIEW: 'warning',
  APPROVED: 'success',
  APPLIED: 'success',
  REJECTED: 'danger',
}

const STATUS_LABEL: Record<OptimizationStatus, string> = {
  ASSIGNED: 'Assigned',
  IN_PROGRESS: 'In progress',
  PREPARED: 'Prepared',
  REVIEW: 'In review',
  APPROVED: 'Approved',
  APPLIED: 'Applied',
  REJECTED: 'Changes requested',
}

/** The one action a rep can take from each status. */
const NEXT_ACTION: Partial<Record<OptimizationStatus, { action: string; label: string }>> = {
  ASSIGNED: { action: 'start', label: 'Start' },
  IN_PROGRESS: { action: 'prepare', label: 'Mark prepared' },
  PREPARED: { action: 'submit', label: 'Submit for review' },
  REJECTED: { action: 'revise', label: 'Revise and reopen' },
  APPROVED: { action: 'apply', label: 'Confirm applied' },
}

export function ProfileOptimizationCard({ items }: { items: OptimizationItemRow[] }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<Record<string, { proposedValue: string; evidence: string }>>({})

  if (items.length === 0) return null

  async function act(item: OptimizationItemRow, action: string, reason?: string) {
    setBusy(item.id)
    setError(null)
    try {
      const current = draft[item.id]
      const response = await fetch(`/api/profile-optimization/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          reason,
          proposedValue: current?.proposedValue ?? item.proposed_value,
          evidence: current?.evidence ?? item.evidence,
        }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not update this item')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update this item')
    } finally {
      setBusy(null)
    }
  }

  return (
    <OpsPanel>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-ops-stone">Profile 360</p>
          <h2 className="mt-1 text-[15px] font-semibold text-ops-ink">Profile optimization</h2>
        </div>
        <OpsChip tone="neutral">{items.length} open</OpsChip>
      </div>

      {error && <p className="mt-3 text-[12px] text-ops-danger">{error}</p>}

      <ul className="mt-4 space-y-3">
        {items.map((item) => {
          const next = NEXT_ACTION[item.status]
          const isEditing = item.status === 'IN_PROGRESS' || item.status === 'REJECTED'
          const value = draft[item.id]?.proposedValue ?? item.proposed_value ?? ''
          const evidence = draft[item.id]?.evidence ?? item.evidence ?? ''
          return (
            <li key={item.id} className="rounded-xl bg-ops-surface ring-1 ring-ops-line/70 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-[13px] font-medium text-ops-ink">{item.field_label}</p>
                    <OpsChip tone={STATUS_TONE[item.status]}>{STATUS_LABEL[item.status]}</OpsChip>
                    {item.source === 'ai_suggestion' && (
                      <OpsChip tone="neutral"><Sparkles /> Suggestion</OpsChip>
                    )}
                  </div>
                  {item.current_value && (
                    <p className="mt-1.5 text-[12px] text-ops-stone">
                      Current: <span className="text-ops-graphite">{item.current_value}</span>
                    </p>
                  )}
                  {item.rejection_reason && (
                    <p className="mt-1.5 text-[12px] text-ops-danger">Requested: {item.rejection_reason}</p>
                  )}
                </div>
                {next && (
                  <button
                    type="button"
                    disabled={busy === item.id}
                    onClick={() => void act(item, next.action)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-ops-ink px-2.5 py-1.5 text-[12px] font-medium text-ops-surface transition-transform enabled:active:scale-[0.98] disabled:opacity-50"
                  >
                    {item.status === 'APPROVED' ? <Check /> : item.status === 'REJECTED' ? <RotateCcw /> : item.status === 'PREPARED' ? <Send /> : <ArrowRight />}
                    {next.label}
                  </button>
                )}
              </div>

              {isEditing && (
                <div className="mt-3 space-y-2">
                  <label className="block">
                    <span className="text-[11px] font-medium uppercase tracking-[0.1em] text-ops-stone">Proposed value</span>
                    <textarea
                      className="mt-1 min-h-[64px] w-full rounded-lg border border-ops-line bg-ops-surface-2 px-2.5 py-2 text-[12px] text-ops-ink outline-none focus:border-ops-accent/50"
                      value={value}
                      onChange={(event) => setDraft((current) => ({ ...current, [item.id]: { proposedValue: event.target.value, evidence } }))}
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-medium uppercase tracking-[0.1em] text-ops-stone">Supporting evidence</span>
                    <input
                      className="mt-1 h-8 w-full rounded-lg border border-ops-line bg-ops-surface-2 px-2.5 text-[12px] text-ops-ink outline-none focus:border-ops-accent/50"
                      value={evidence}
                      onChange={(event) => setDraft((current) => ({ ...current, [item.id]: { proposedValue: value, evidence: event.target.value } }))}
                    />
                  </label>
                  <p className="text-[11px] text-ops-stone">Only submit a proposal you can support with real experience.</p>
                </div>
              )}

              {!isEditing && item.proposed_value && (
                <p className="mt-1.5 text-[12px] text-ops-graphite">
                  Proposed: {item.proposed_value}
                </p>
              )}
            </li>
          )
        })}
      </ul>

      {items.every((item) => item.status === 'APPLIED') && (
        <OpsEmpty title="No open optimization work" body="New improvements assigned by your manager appear here." />
      )}
    </OpsPanel>
  )
}
