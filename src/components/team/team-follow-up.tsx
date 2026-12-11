'use client'

/**
 * Owner follow-up composer.
 *
 * One canonical action: builds an assigned FOLLOW_UP task and posts it to
 * `/api/tasks`, so it lands in the assignee's Today through the existing
 * unified-task projection. Relationship is recorded explicitly so a talent,
 * partnership or channel contact is never written as a confirmed deal.
 */
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Dialog, DialogActions } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import {
  FOLLOWUP_RELATIONSHIPS,
  FOLLOWUP_RELATIONSHIP_LABELS,
  isFollowUpRelationship,
  submitOwnerFollowUp,
  type FollowUpRelationship,
  type OwnerFollowUpTask,
} from '@/lib/operations/followups'

export interface TeamFollowUpProps {
  reps: Array<{ id: string; name: string }>
  defaultAssigneeId?: string
  defaultCompany?: string
  defaultLeadId?: string
  defaultRevenueIdentityId?: string
  defaultRelationship?: FollowUpRelationship
  label?: string
  onCreated?: (result: { id: string; task: OwnerFollowUpTask }) => void
}

function atLocal(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  d.setHours(17, 0, 0, 0)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function TeamFollowUp({
  reps,
  defaultAssigneeId,
  defaultCompany = '',
  defaultLeadId,
  defaultRevenueIdentityId,
  defaultRelationship = 'opportunity',
  label = 'Add follow-up',
  onCreated,
}: TeamFollowUpProps) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [assigneeRepId, setAssigneeRepId] = useState(defaultAssigneeId ?? reps[0]?.id ?? '')
  const [company, setCompany] = useState(defaultCompany)
  const [relationship, setRelationship] = useState<FollowUpRelationship>(
    isFollowUpRelationship(defaultRelationship) ? defaultRelationship : 'opportunity',
  )
  const [note, setNote] = useState('')
  const [dueLocal, setDueLocal] = useState(atLocal(1))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ id: string; task: OwnerFollowUpTask } | null>(null)

  // Reset on open, not in an effect: the defaults are props at click time.
  function openForm() {
    setAssigneeRepId(defaultAssigneeId ?? reps[0]?.id ?? '')
    setCompany(defaultCompany)
    setRelationship(isFollowUpRelationship(defaultRelationship) ? defaultRelationship : 'opportunity')
    setNote('')
    setDueLocal(atLocal(1))
    setError(null)
    setDone(null)
    setOpen(true)
  }

  async function submit() {
    if (!assigneeRepId || !company.trim()) {
      setError('Assignee and company are required')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await submitOwnerFollowUp({
        assigneeRepId,
        company: company.trim(),
        relationship,
        note: note.trim() || null,
        dueAt: dueLocal ? new Date(dueLocal).toISOString() : null,
        leadId: defaultLeadId ?? null,
        revenueIdentityId: defaultRevenueIdentityId ?? null,
      })
      setDone(result)
      onCreated?.(result)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add follow-up')
    } finally {
      setBusy(false)
    }
  }

  const assigneeName = reps.find((rep) => rep.id === assigneeRepId)?.name ?? 'the assignee'

  return (
    <>
      <button
        type="button"
        onClick={openForm}
        className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3 py-2 text-[13px] font-medium text-on-solid transition-transform active:scale-[0.98]"
      >
        {label}
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={done ? 'Follow-up assigned' : 'Add owner follow-up'}
        description={
          done
            ? undefined
            : 'Creates an assigned task in the assignee’s Today. Relationship is recorded, never assumed.'
        }
        className="max-w-lg"
      >
        {done ? (
          <div className="space-y-4">
            <p className="text-[13px] text-graphite">
              <span className="font-medium text-ink">{done.task.title}</span> is now in{' '}
              <span className="font-medium text-ink">{assigneeName}</span>’s Today as a follow-up task.
            </p>
            <p className="rounded-lg bg-bone px-3 py-2 text-[12px] text-stone">
              Relationship: {FOLLOWUP_RELATIONSHIP_LABELS[done.task.relationship]} · due{' '}
              {new Date(done.task.dueAt).toLocaleString()}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-graphite">Assignee</span>
              <select
                className="w-full rounded-lg border border-line bg-bone px-3 py-2 text-[13px] text-ink"
                value={assigneeRepId}
                onChange={(event) => setAssigneeRepId(event.target.value)}
              >
                {reps.length === 0 && <option value="">No assignable reps</option>}
                {reps.map((rep) => (
                  <option key={rep.id} value={rep.id}>
                    {rep.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-graphite">
                Company or person <span className="text-status-danger" aria-hidden="true">*</span>
              </span>
              <input
                className="w-full rounded-lg border border-line bg-bone px-3 py-2 text-[13px] text-ink"
                value={company}
                onChange={(event) => setCompany(event.target.value)}
                placeholder="Who is this about?"
                required
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-graphite">Relationship</span>
              <select
                className="w-full rounded-lg border border-line bg-bone px-3 py-2 text-[13px] text-ink"
                value={relationship}
                onChange={(event) => setRelationship(event.target.value as FollowUpRelationship)}
              >
                {FOLLOWUP_RELATIONSHIPS.map((value) => (
                  <option key={value} value={value}>
                    {FOLLOWUP_RELATIONSHIP_LABELS[value]}
                  </option>
                ))}
              </select>
              <span className="text-[11px] text-stone">
                Talent, partnership and channel contacts are never written as confirmed deals.
              </span>
            </label>

            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-graphite">Due</span>
              <input
                type="datetime-local"
                className="w-full rounded-lg border border-line bg-bone px-3 py-2 text-[13px] text-ink"
                value={dueLocal}
                onChange={(event) => setDueLocal(event.target.value)}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-graphite">Note</span>
              <textarea
                className="min-h-[72px] w-full rounded-lg border border-line bg-bone px-3 py-2 text-[13px] text-ink"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="What should they do? No raw conversation content."
              />
            </label>

            {error && (
              <p className="text-[12px] text-status-danger" role="alert">
                {error}
              </p>
            )}
          </div>
        )}

        <DialogActions className="mt-5">
          {done ? (
            <Button type="button" onClick={() => setOpen(false)}>
              Close
            </Button>
          ) : (
            <>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
                Cancel
              </Button>
              <Button type="button" onClick={submit} disabled={busy || !company.trim()}>
                {busy ? 'Assigning…' : 'Assign follow-up'}
              </Button>
            </>
          )}
        </DialogActions>
      </Dialog>
    </>
  )
}
