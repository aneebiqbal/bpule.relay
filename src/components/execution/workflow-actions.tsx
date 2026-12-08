'use client'

/**
 * Cross-product workflow actions — the client surface for the execution API.
 *
 * Each button is a thin fetch: it sends canonical ids and renders the plan the
 * server returned. No routing, no store, no side effect beyond the request.
 */
import { useState } from 'react'
import { cn } from 'cn'

interface WorkflowActionsProps {
  /** Captured opportunity id for assign / proposal-context. */
  dossierId?: string
  assigneeRepId?: string
  /** Lead id for the won handoff. */
  leadId?: string
  /** Lead, Upwork job, captured prospect or opportunity dossier id for proposal-context. */
  dossierKind?: 'lead' | 'upwork_job' | 'captured_prospect' | 'opportunity_dossier'
  profileId?: string
  /** Rep id for coaching. */
  repId?: string
  /** Content-opportunity ids for the Studio brief. */
  problemIds?: string[]
  /** Free-text fallback for the Studio brief. */
  studioQuery?: string
  /** Restrict which action buttons render (e.g. a surface that already converts). */
  only?: ActionKey[]
  onResult?: (result: { action: string; ok: boolean; data?: unknown; error?: string }) => void
}

type ActionKey = 'assign' | 'proposal-context' | 'handoff' | 'studio-brief' | 'coaching'

const BUTTON_CLASS =
  'inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors duration-200 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50'

export function WorkflowActions({
  dossierId,
  assigneeRepId,
  leadId,
  dossierKind = 'lead',
  profileId,
  repId,
  problemIds,
  studioQuery,
  only,
  onResult,
}: WorkflowActionsProps) {
  const [busy, setBusy] = useState<ActionKey | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  async function run(action: ActionKey, path: string, body: Record<string, unknown>) {
    setBusy(action)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const message = typeof data.error === 'string' ? data.error : 'The workflow action failed.'
        setError(message)
        onResult?.({ action, ok: false, error: message })
        return
      }
      const message =
        action === 'assign'
          ? `Lead ${data.action === 'reuse' ? 'reused' : 'created'} · task ${data.taskCreated ? 'opened' : 'already open'}`
          : action === 'proposal-context'
            ? `${data.context.evidenceRefs.length} approved evidence ref(s)`
            : action === 'handoff'
              ? `Handoff ${data.handoffCreated ? 'recorded' : 'already recorded'}`
              : action === 'studio-brief'
                ? `Studio brief ${data.created ? 'created' : 'already exists'}`
                : data.created
                  ? 'Coaching task opened'
                  : data.reason ?? 'Coaching already covered'
      setNotice(message)
      onResult?.({ action, ok: true, data })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Network error.'
      setError(message)
      onResult?.({ action, ok: false, error: message })
    } finally {
      setBusy(null)
    }
  }

  const actions: Array<{ key: ActionKey; label: string; path: string; body: Record<string, unknown>; enabled: boolean }> = [
    {
      key: 'assign',
      label: 'Assign opportunity',
      path: '/api/execution/assign',
      body: { dossierId, assigneeRepId },
      enabled: Boolean(dossierId && assigneeRepId),
    },
    {
      key: 'proposal-context',
      label: 'Build proposal context',
      path: '/api/execution/proposal-context',
      // A lead surface passes leadId, not dossierId; the lead id is the target.
      body: {
        dossierId: dossierId ?? (dossierKind === 'lead' && leadId ? leadId : undefined),
        dossierKind,
        profileId,
      },
      enabled: Boolean(dossierId ?? (dossierKind === 'lead' ? leadId : undefined)),
    },
    {
      key: 'handoff',
      label: 'Hand off won lead',
      path: '/api/execution/handoff',
      body: { leadId },
      enabled: Boolean(leadId),
    },
    {
      key: 'studio-brief',
      label: 'Create Studio brief',
      path: '/api/execution/studio-brief',
      body: problemIds?.length ? { problemIds } : { query: studioQuery },
      enabled: Boolean((problemIds && problemIds.length > 0) || studioQuery),
    },
    {
      key: 'coaching',
      label: 'Coach rep',
      path: '/api/execution/coaching',
      body: { repId },
      enabled: Boolean(repId),
    },
  ]

  const visible = actions.filter((action) => action.enabled && (!only || only.includes(action.key)))
  if (visible.length === 0) return null

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {visible.map((action) => (
          <button
            key={action.key}
            type="button"
            disabled={busy !== null}
            onClick={() => run(action.key, action.path, action.body)}
            className={cn(BUTTON_CLASS, 'bg-black/5 text-ink hover:bg-black/10')}
          >
            {busy === action.key ? 'Working…' : action.label}
          </button>
        ))}
      </div>
      {error ? <p className="text-sm text-status-danger">{error}</p> : null}
      {notice ? <p className="text-sm text-status-success">{notice}</p> : null}
    </div>
  )
}
