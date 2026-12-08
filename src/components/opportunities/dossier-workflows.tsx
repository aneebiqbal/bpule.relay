'use client'

/**
 * Dossier workflows — assign, proposal context and the status control.
 *
 * The assignee picker defaults to the viewer: `/api/execution/assign` lets a
 * rep assign to themselves, and managers may pick any rep in the org. Status
 * changes go through the idempotent `/api/opportunities/[id]/status` route;
 * conversion owns CONVERTED, so it is never offered here.
 */
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { WorkflowActions } from '@/components/execution/workflow-actions'
import type { DossierStatus } from '@/lib/opportunities/dossier'

const STATUS_LABEL: Record<string, string> = {
  OPEN: 'Open',
  QUALIFIED: 'Qualified',
  CONVERTED: 'Converted',
  ARCHIVED: 'Archived',
}

const ACTION_BUTTON_CLASS =
  'inline-flex items-center gap-1.5 rounded-full bg-black/5 px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-black/10 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50'

export function DossierWorkflows({
  dossierId,
  status,
  converted,
  reps,
  currentRepId,
}: {
  dossierId: string
  status: DossierStatus
  converted: boolean
  reps: Array<{ id: string; name: string }>
  currentRepId: string
}) {
  const [assigneeRepId, setAssigneeRepId] = useState(currentRepId)
  const router = useRouter()
  const [currentStatus, setCurrentStatus] = useState<DossierStatus>(status)
  const [busy, setBusy] = useState<'QUALIFIED' | 'ARCHIVED' | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const options = reps.some((rep) => rep.id === currentRepId)
    ? reps
    : [{ id: currentRepId, name: 'You' }, ...reps]

  async function changeStatus(next: 'QUALIFIED' | 'ARCHIVED') {
    setBusy(next)
    setError(null)
    setNotice(null)
    try {
      const response = await fetch(`/api/opportunities/${dossierId}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: next }),
      })
      const payload = (await response.json().catch(() => ({}))) as {
        status?: DossierStatus
        error?: string
      }
      if (!response.ok) throw new Error(payload.error ?? 'Could not update the status.')
      const resolved = payload.status ?? next
      setCurrentStatus(resolved)
      setNotice(resolved === next ? `Status set to ${STATUS_LABEL[resolved] ?? resolved}.` : `Already ${STATUS_LABEL[resolved] ?? resolved}.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the status.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-[12px] text-graphite">
        Assignee
        <select
          value={assigneeRepId}
          onChange={(event) => setAssigneeRepId(event.target.value)}
          className="rounded-lg bg-bone-raised px-3 py-2 text-[13px] text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-cobalt"
        >
          {options.map((rep) => (
            <option key={rep.id} value={rep.id}>{rep.name}</option>
          ))}
        </select>
      </label>

      <WorkflowActions
        dossierId={dossierId}
        dossierKind="opportunity_dossier"
        assigneeRepId={assigneeRepId}
        only={['assign', 'proposal-context']}
        onResult={(result) => {
          // Assign converts the dossier; refresh so the convert panel and the
          // converted-lead link reflect the canonical state.
          if (result.ok && result.action === 'assign') router.refresh()
        }}
      />

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12px] text-graphite">
          Status: {STATUS_LABEL[currentStatus] ?? currentStatus}
          {converted ? ' · conversion owns this record' : ''}
        </span>
        {currentStatus !== 'CONVERTED' ? (
          <>
            <button
              type="button"
              onClick={() => void changeStatus('QUALIFIED')}
              disabled={busy !== null || currentStatus === 'QUALIFIED'}
              className={ACTION_BUTTON_CLASS}
            >
              {busy === 'QUALIFIED' ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
              Qualify
            </button>
            <button
              type="button"
              onClick={() => void changeStatus('ARCHIVED')}
              disabled={busy !== null || currentStatus === 'ARCHIVED'}
              className={ACTION_BUTTON_CLASS}
            >
              {busy === 'ARCHIVED' ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
              Archive
            </button>
          </>
        ) : null}
      </div>

      {error ? <p role="alert" className="text-[12px] text-status-danger">{error}</p> : null}
      {notice ? <p className="text-[12px] text-status-success">{notice}</p> : null}
    </div>
  )
}
