'use client'

/**
 * Rep-facing weak-message flag, mounted directly on generated/sent outbound
 * messages in the lead conversation and the Overview history. One click opens a
 * category + short reason; the flagged/reviewed state and the manager's approved
 * alternative render in place — no separate page.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Check, Flag } from 'lucide-react'
import { cn } from 'cn'
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_CATEGORY_LABELS,
  type FeedbackCategory,
} from '@/lib/relay/feedback-categories'

export interface LeadFeedbackItem {
  id: string
  message_id: string
  category: string | null
  reason: string
  status: 'OPEN' | 'APPROVED' | 'DISMISSED'
  approved_text: string | null
  coaching_note: string | null
  coachingTask: { id: string; status: string } | null
}

/** Flags for one lead, keyed by message. One request per mounted surface. */
export function useLeadFeedback(leadId: string) {
  const [items, setItems] = useState<LeadFeedbackItem[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/leads/${leadId}/feedback`)
      if (!res.ok) return
      const json = (await res.json()) as { items?: LeadFeedbackItem[] }
      setItems(json.items ?? [])
    } catch {
      /* offline: leave the last list */
    } finally {
      setLoading(false)
    }
  }, [leadId])

  useEffect(() => {
    setLoading(true)
    void load()
  }, [load])

  const byMessage = useMemo(() => new Map(items.map((item) => [item.message_id, item])), [items])
  return { items, byMessage, loading, reload: load }
}

const STATUS_LABEL: Record<LeadFeedbackItem['status'], string> = {
  OPEN: 'Flagged · awaiting review',
  APPROVED: 'Reviewed · alternative approved',
  DISMISSED: 'Reviewed · dismissed',
}

export function MessageFlagControl({
  leadId,
  messageId,
  item,
  onFlagged,
  align = 'left',
}: {
  leadId: string
  messageId: string
  item: LeadFeedbackItem | null
  onFlagged: () => void
  align?: 'left' | 'right'
}) {
  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState<FeedbackCategory>('generic')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    if (busy || !reason.trim()) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/leads/${leadId}/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId, category, reason }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(data.error || 'Could not record the flag.')
      setOpen(false)
      setReason('')
      onFlagged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record the flag.')
    } finally {
      setBusy(false)
    }
  }

  if (item) {
    return (
      <span className={cn('mt-1 flex flex-wrap items-center gap-1.5 text-[11px]', align === 'right' && 'justify-end')}>
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium',
            item.status === 'APPROVED' && 'bg-status-success/10 text-status-success',
            item.status === 'DISMISSED' && 'bg-bone-raised text-stone',
            item.status === 'OPEN' && 'bg-status-warning/10 text-status-warning',
          )}
        >
          <Flag className="size-3" aria-hidden="true" />
          {STATUS_LABEL[item.status]}
        </span>
        {item.category && (
          <span className="text-stone">{FEEDBACK_CATEGORY_LABELS[item.category as FeedbackCategory] ?? item.category}</span>
        )}
        {item.status === 'APPROVED' && item.approved_text && (
          <span className="text-graphite">
            · Approved alternative: <span className="font-medium text-ink">{item.approved_text}</span>
          </span>
        )}
        {item.coaching_note && <span className="text-graphite">· Coaching: {item.coaching_note}</span>}
        {item.coachingTask && (
          <Link
            href={`/tasks?task=assigned:${item.coachingTask.id}`}
            className="font-medium text-cobalt-ink hover:underline"
          >
            · Coaching task ({item.coachingTask.status.toLowerCase()}) →
          </Link>
        )}
      </span>
    )
  }

  return (
    <span className="inline-block" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Flag this message as weak"
        title="Flag as weak"
        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-stone transition-colors hover:bg-bone-raised hover:text-ink"
      >
        <Flag className="size-3" aria-hidden="true" />
        Flag
      </button>
      {open && (
        <span
          className={cn(
            'mt-1 block w-full max-w-[16rem] rounded-lg border border-line bg-bone-raised p-3 text-left shadow-lg',
            align === 'right' && 'ml-auto',
          )}
        >
          <span className="block text-[12px] font-medium text-ink">Flag this message as weak</span>
          <label className="mt-2 block text-[11px] text-stone">
            Category
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
              className="mt-1 w-full rounded-md border border-line bg-bone px-2 py-1.5 text-[12px] text-ink"
            >
              {FEEDBACK_CATEGORIES.map((value) => (
                <option key={value} value={value}>
                  {FEEDBACK_CATEGORY_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
          <label className="mt-2 block text-[11px] text-stone">
            Reason (short)
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              maxLength={280}
              placeholder="What makes this message weak?"
              className="mt-1 w-full rounded-md border border-line bg-bone px-2 py-1.5 text-[12px] text-ink"
            />
          </label>
          {error && (
            <span role="alert" className="mt-1 block text-[11px] text-status-danger">
              {error}
            </span>
          )}
          <span className="mt-2 flex items-center gap-2">
            <button
              type="button"
              disabled={busy || !reason.trim()}
              onClick={() => void submit()}
              className="inline-flex items-center gap-1 rounded-md bg-ink px-2.5 py-1 text-[12px] font-medium text-bone transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              <Check className="size-3" aria-hidden="true" />
              {busy ? 'Flagging…' : 'Flag message'}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-[12px] text-graphite hover:text-ink"
            >
              Cancel
            </button>
          </span>
        </span>
      )}
    </span>
  )
}
