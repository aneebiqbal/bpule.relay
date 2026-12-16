import Link from 'next/link'
import { V4Panel, V4PanelHeader, V4Chip } from '@/components/v4/primitives'
import { FEEDBACK_CATEGORY_LABELS } from '@/lib/relay/feedback-categories'
import type { CoachingSignal } from '@/lib/training/coaching-signals'

/**
 * Quality → coaching lifecycle: every confirmed concern, the coaching task the
 * review opened, the exercise that addresses it and whether it has recurred.
 * Unassigned and unresolved states are shown honestly — never auto-penalised.
 */
export function CoachingSignals({ signals }: { signals: CoachingSignal[] }) {
  const withTask = signals.filter((row) => row.taskId).length
  const recurring = signals.filter((row) => row.recurrence >= 2).length

  return (
    <V4Panel>
      <V4PanelHeader
        eyebrow="Quality → coaching"
        title="Confirmed concerns and coaching"
        hint={`${signals.length} confirmed · ${withTask} with a coaching task${recurring > 0 ? ` · ${recurring} recurring` : ''}`}
      />
      {signals.length === 0 ? (
        <p className="px-4 py-4 text-[13px] text-graphite sm:px-5">
          No confirmed quality concerns yet. A concern appears here after a manager approves a flag; nothing is added from an unreviewed AI judgement.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-line/70">
          {signals.map((row) => (
            <li key={row.feedbackId} className="px-4 py-3 sm:px-5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-[13px] font-medium text-ink">{row.repName ?? 'Unknown rep'}</span>
                {row.category && (
                  <V4Chip tone="warning">{FEEDBACK_CATEGORY_LABELS[row.category]}</V4Chip>
                )}
                {row.recurrence >= 2 && (
                  <V4Chip tone="danger">recurring ×{row.recurrence}</V4Chip>
                )}
                <span className="ml-auto text-[11px] text-stone">
                  {row.reviewedAt ? new Date(row.reviewedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'reviewed'}
                </span>
              </div>
              {row.reason && <p className="mt-1.5 text-[12px] leading-relaxed text-graphite">{row.reason}</p>}
              {row.coachingNote && (
                <p className="mt-1 text-[12px] text-ink">
                  <span className="font-medium">Coaching note:</span> {row.coachingNote}
                </p>
              )}
              {row.approvedText && (
                <p className="mt-1 text-[12px] text-graphite">
                  <span className="font-medium text-ink">Approved alternative:</span> {row.approvedText}
                </p>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                {row.taskId ? (
                  <Link
                    href={`/tasks?task=assigned:${row.taskId}`}
                    className="inline-flex items-center gap-1 font-medium text-orange-ink underline-offset-2 hover:underline"
                  >
                    Coaching task · {row.taskStatus ?? 'open'} →
                  </Link>
                ) : (
                  <span className="text-stone">No coaching task assigned</span>
                )}
                {row.exerciseId && (
                  <Link
                    href="/training"
                    className="inline-flex items-center gap-1 font-medium text-cobalt-ink underline-offset-2 hover:underline"
                  >
                    Exercise {row.exerciseId} →
                  </Link>
                )}
                {row.leadId && (
                  <Link
                    href={`/leads/${row.leadId}`}
                    className="inline-flex items-center gap-1 text-stone underline-offset-2 hover:underline"
                  >
                    Source lead
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </V4Panel>
  )
}
