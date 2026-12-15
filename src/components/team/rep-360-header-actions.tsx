'use client'

/**
 * Employee 360 — header actions.
 *
 * One primary management action and one contextual menu. The eight competing
 * buttons the page used to render all resolve to a link or a canonical writer,
 * so moving them into the menu loses no capability.
 */
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ChevronDown } from 'lucide-react'
import { cn } from 'cn'
import { AssignTaskButton } from '@/components/operations/assign-task-button'
import { RequestUpdateButton } from '@/components/operations/request-update-button'
import { WorkflowActions } from '@/components/execution/workflow-actions'
import { InterventionMenu } from '@/components/operations/intervention-menu'

export function RepHeaderActions({
  repId,
  reps,
  canAssign,
  notesAnchor,
}: {
  repId: string
  reps: Array<{ id: string; name: string }>
  canAssign: boolean
  notesAnchor: string
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const link =
    'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[12px] text-ops-graphite transition-colors hover:bg-ops-surface hover:text-ops-ink focus-visible:outline-none focus-visible:bg-ops-surface'

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canAssign ? <AssignTaskButton reps={reps} defaultAssigneeId={repId} /> : null}
      <div ref={rootRef} className="relative">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="rep-manage-menu"
          onClick={() => setOpen((value) => !value)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-ops-surface px-3 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line transition-colors hover:bg-ops-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/50"
        >
          Manage
          <ChevronDown className={cn('size-3.5 text-ops-stone transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
        {open ? (
          <div
            id="rep-manage-menu"
            role="group"
            aria-label="Manage employee"
            className="absolute right-0 z-30 mt-1.5 w-56 rounded-xl bg-ops-surface p-1.5 shadow-[0_18px_40px_-20px_rgba(16,18,20,0.4)] ring-1 ring-ops-line"
          >
            <Link href={`/team/${repId}?tab=profiles`} onClick={() => setOpen(false)} className={link}>
              Profiles
              <span className="text-ops-stone">→</span>
            </Link>
            <Link
              href={canAssign ? `/team/${repId}?tab=schedule` : `/admin/targets`}
              onClick={() => setOpen(false)}
              className={link}
            >
              Edit targets
              <span className="text-ops-stone">→</span>
            </Link>
            <Link href={`/chats?rep=${repId}`} onClick={() => setOpen(false)} className={link}>
              Open inbox
              <span className="text-ops-stone">→</span>
            </Link>
            <Link href={`/team/${repId}?tab=work`} onClick={() => setOpen(false)} className={link}>
              Open work
              <span className="text-ops-stone">→</span>
            </Link>
            <div className="my-1 h-px bg-ops-line" />
            <div
              onClick={() => setOpen(false)}
              className="[&>button]:h-auto [&>button]:w-full [&>button]:justify-start [&>button]:rounded-lg [&>button]:border-0 [&>button]:bg-transparent [&>button]:px-2.5 [&>button]:py-1.5 [&>button]:text-left [&>button]:text-[12px] [&>button]:text-ops-graphite [&>button]:hover:bg-ops-surface [&>button]:hover:text-ops-ink"
            >
              <RequestUpdateButton
                reps={reps}
                defaultAssigneeId={repId}
                label="Request an update"
                title="Update needed"
              />
              {canAssign ? <WorkflowActions repId={repId} only={['coaching']} /> : null}
            </div>
          </div>
        ) : null}
      </div>
      <div className="[&>button]:h-9 [&>button]:rounded-lg [&>button]:bg-ops-surface [&>button]:ring-1 [&>button]:ring-ops-line [&>button]:text-[12px] [&>button]:font-medium [&>button]:text-ops-ink">
        <InterventionMenu
          repId={repId}
          reps={reps}
          canAssign={canAssign}
          notesAnchor={notesAnchor}
          label="Intervene"
        />
      </div>
    </div>
  )
}