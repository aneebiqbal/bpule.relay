'use client'

import { useState } from 'react'
import { Dialog, DialogActions } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import type { TaskTemplateRow } from '@/lib/tasks/assignment'

const RECURRENCE_LABEL: Record<TaskTemplateRow['recurrence'], string> = {
  NONE: 'One-off',
  DAILY: 'Daily',
  WEEKDAYS: 'Weekdays',
}

/**
 * Reusable daily templates. Using a template writes real assigned tasks through
 * the canonical API; the dialog never creates a second task store.
 */
export function TaskTemplateDialog({
  open,
  onClose,
  templates,
  onChanged,
}: {
  open: boolean
  onClose: () => void
  templates: TaskTemplateRow[]
  onChanged: () => void
}) {
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleUseTemplate(id: string) {
    setBusyId(id)
    setError(null)
    try {
      const res = await fetch(`/api/tasks/templates/${id}/use`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Could not use the template')
      onClose()
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not use the template')
    } finally {
      setBusyId(null)
    }
  }

  async function handleDeactivate(id: string) {
    setBusyId(id)
    setError(null)
    try {
      const res = await fetch(`/api/tasks/templates/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ patch: { active: false } }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Could not deactivate')
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not deactivate')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Daily templates"
      description="Reusable task shapes. Using one creates real assigned tasks."
      className="max-w-xl"
    >
      <div className="space-y-2">
        {templates.length === 0 && (
          <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[13px] text-graphite">
            No templates yet. Create a task and tick “Also save as reusable template”.
          </p>
        )}
        {templates.map((template) => (
          <div
            key={template.id}
            className="flex items-start justify-between gap-3 rounded-lg border border-line bg-bone px-3 py-2.5"
          >
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-ink">{template.name}</p>
              <p className="truncate text-[12px] text-graphite">{template.title}</p>
              <p className="mt-0.5 text-[11px] text-stone">
                {RECURRENCE_LABEL[template.recurrence]}
                {template.quantity_target != null ? ` · target ${template.quantity_target}` : ''}
                {' · '}
                {template.assignee_rep_ids.length} assignee{template.assignee_rep_ids.length === 1 ? '' : 's'}
                {template.active ? '' : ' · inactive'}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                disabled={busyId === template.id || !template.active}
                onClick={() => handleUseTemplate(template.id)}
              >
                {busyId === template.id ? 'Using…' : 'Use'}
              </Button>
              {template.active && (
                <Button type="button" variant="ghost" disabled={busyId === template.id} onClick={() => handleDeactivate(template.id)}>
                  Deactivate
                </Button>
              )}
            </div>
          </div>
        ))}
        {error && (
          <p role="alert" className="text-[12px] text-status-danger">{error}</p>
        )}
      </div>
      <DialogActions className="mt-4">
        <Button type="button" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </DialogActions>
    </Dialog>
  )
}
