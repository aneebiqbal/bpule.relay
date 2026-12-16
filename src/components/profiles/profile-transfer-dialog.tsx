'use client'

/**
 * Profile open-work transfer — move every open task on one professional
 * identity to another active rep, with an exact preview before the confirm.
 *
 * The writer is the canonical profile-scoped transfer; historical attribution
 * and `TASK_REASSIGNED` events are preserved. Done/cancelled work never moves.
 */
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Dialog, DialogActions } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

interface TransferTask {
  id: string
  title: string
  status: string
  dueAt: string | null
}

export function ProfileTransferDialog({
  open,
  onClose,
  profileId,
  profileName,
  reps,
}: {
  open: boolean
  onClose: () => void
  profileId: string
  profileName: string
  reps: Array<{ id: string; name: string }>
}) {
  const router = useRouter()
  const [toRepId, setToRepId] = useState('')
  const [preview, setPreview] = useState<TransferTask[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<number | null>(null)

  useEffect(() => {
    if (!open) return
    setToRepId('')
    setPreview(null)
    setError(null)
    setDone(null)
  }, [open])

  async function loadPreview(targetRepId: string) {
    if (!targetRepId) {
      setPreview(null)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/team/profiles/${profileId}/transfer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toRepId: targetRepId, preview: true }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not preview the transfer.')
      setPreview(Array.isArray(body.preview?.tasks) ? body.preview.tasks : [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not preview the transfer.')
      setPreview(null)
    } finally {
      setBusy(false)
    }
  }

  async function apply() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/team/profiles/${profileId}/transfer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toRepId }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not transfer the work.')
      setDone(typeof body.transferred === 'number' ? body.transferred : 0)
      setPreview(null)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not transfer the work.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title="Transfer open work">
      <div className="space-y-3">
        <div>
          <h2 className="text-[16px] font-medium text-ink">Transfer open work</h2>
          <p className="mt-0.5 text-[13px] text-stone">
            Move every open task on {profileName} to one active rep. Done and cancelled work stays untouched;
            history and attribution are preserved.
          </p>
        </div>

        <label className="block">
          <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Transfer to</span>
          <select
            value={toRepId}
            onChange={(event) => {
              const value = event.target.value
              setToRepId(value)
              setDone(null)
              void loadPreview(value)
            }}
            className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
          >
            <option value="">Choose…</option>
            {reps.map((rep) => (
              <option key={rep.id} value={rep.id}>{rep.name}</option>
            ))}
          </select>
        </label>

        <div className="rounded-lg border border-line bg-bone-raised p-2.5 text-[12px] text-graphite">
          <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Impact</p>
          {preview === null ? (
            <p className="mt-1">Choose a rep to see exactly which open tasks would move.</p>
          ) : preview.length === 0 ? (
            <p className="mt-1">No open tasks on this profile — nothing will move.</p>
          ) : (
            <>
              <p className="mt-1">{preview.length} open task{preview.length === 1 ? '' : 's'} will move. Open conversations stay with the profile.</p>
              <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto">
                {preview.map((task) => (
                  <li key={task.id} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-ink">{task.title}</span>
                    <span className="shrink-0 text-stone">
                      {task.status.replace('_', ' ').toLowerCase()}
                      {task.dueAt ? ` · due ${task.dueAt.slice(0, 10)}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        {error ? <p role="alert" className="text-[12px] text-status-danger">{error}</p> : null}
        {done !== null ? <p className="text-[12px] text-status-success">Transferred {done} tasks.</p> : null}
      </div>

      <DialogActions>
        <Button variant="ghost" onClick={onClose}>Close</Button>
        <Button disabled={busy || !toRepId || (preview?.length ?? 0) === 0} onClick={() => void apply()}>
          {busy ? 'Working…' : `Transfer ${preview?.length ?? 0} tasks`}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
