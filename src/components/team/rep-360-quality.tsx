'use client'

/**
 * Employee 360 — Quality & feedback.
 *
 * Reuses the canonical communication-audit surface (`ManagerFeedbackReview`)
 * scoped to this employee, then the bounded learning corrections and training
 * progress. A flag stays a human preference; the business outcome is derived
 * separately by the canonical authority.
 */
import Link from 'next/link'
import { useState } from 'react'
import { V4Chip, V4Empty, V4Panel, V4PanelHeader } from '@/components/v4/primitives'
import { ManagerFeedbackReview } from '@/components/manager/feedback-review'
import type { ManagerFeedbackItem } from '@/lib/relay/feedback'
import type { TrainingProgressRow } from '@/lib/training/service'

export interface CorrectionRow {
  id: string
  categoryLabel: string
  preference: string
}

const STATUS_LABEL: Record<TrainingProgressRow['status'], string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  submitted: 'Awaiting review',
  passed: 'Passed',
  needs_coaching: 'Needs coaching',
}

const STATUS_TONE: Record<TrainingProgressRow['status'], 'neutral' | 'warning' | 'success' | 'danger'> = {
  not_started: 'neutral',
  in_progress: 'neutral',
  submitted: 'warning',
  passed: 'success',
  needs_coaching: 'danger',
}

function trainingSummary(rows: TrainingProgressRow[]): { total: number; passed: number; submitted: number; needsCoaching: number } {
  return {
    total: rows.length,
    passed: rows.filter((row) => row.status === 'passed').length,
    submitted: rows.filter((row) => row.status === 'submitted').length,
    needsCoaching: rows.filter((row) => row.status === 'needs_coaching').length,
  }
}

export function RepQuality({
  repName,
  feedback,
  corrections,
  training,
}: {
  repName: string
  feedback: ManagerFeedbackItem[]
  corrections: CorrectionRow[]
  training: TrainingProgressRow[]
}) {
  const [tab, setTab] = useState<'flags' | 'training'>('flags')
  const open = feedback.filter((item) => item.status === 'OPEN').length
  const summary = trainingSummary(training)

  return (
    <div className="space-y-5">
      <V4Panel>
        <V4PanelHeader
          eyebrow="Quality"
          title={`${repName} — flags, reviews & coaching`}
          hint="Human-preference signals and their reviews. Outcomes stay with the lead."
          action={
            <div className="flex rounded-lg border border-line bg-bone p-0.5" role="group" aria-label="Quality section">
              <button
                type="button"
                aria-pressed={tab === 'flags'}
                onClick={() => setTab('flags')}
                className={
                  tab === 'flags'
                    ? 'rounded-md bg-bone px-2.5 py-1 text-[11px] font-medium text-ink shadow-sm'
                    : 'rounded-md px-2.5 py-1 text-[11px] font-medium text-graphite hover:text-ink'
                }
              >
                Flags {feedback.length}
              </button>
              <button
                type="button"
                aria-pressed={tab === 'training'}
                onClick={() => setTab('training')}
                className={
                  tab === 'training'
                    ? 'rounded-md bg-bone px-2.5 py-1 text-[11px] font-medium text-ink shadow-sm'
                    : 'rounded-md px-2.5 py-1 text-[11px] font-medium text-graphite hover:text-ink'
                }
              >
                Training {summary.passed}/{summary.total || 0}
              </button>
            </div>
          }
        />

        {tab === 'flags' ? (
          <div className="mt-4">
            {feedback.length === 0 ? (
              <V4Empty
                title="No weak-message flags"
                body="Flags raised by this person or their manager appear here for review."
              />
            ) : (
              <>
                <p className="mb-3 text-[12px] text-stone">
                  {open} awaiting review · {feedback.length - open} reviewed
                </p>
                <ManagerFeedbackReview items={feedback} />
              </>
            )}
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-bone p-3 ring-1 ring-line/70">
                <dt className="text-[10px] uppercase tracking-[0.12em] text-stone">Exercises</dt>
                <dd className="mt-1 text-[18px] tabular-nums text-ink">{summary.total}</dd>
              </div>
              <div className="rounded-xl bg-bone p-3 ring-1 ring-line/70">
                <dt className="text-[10px] uppercase tracking-[0.12em] text-stone">Passed</dt>
                <dd className="mt-1 text-[18px] tabular-nums text-status-success">{summary.passed}</dd>
              </div>
              <div className="rounded-xl bg-bone p-3 ring-1 ring-line/70">
                <dt className="text-[10px] uppercase tracking-[0.12em] text-stone">Awaiting review</dt>
                <dd className="mt-1 text-[18px] tabular-nums text-status-warning">{summary.submitted}</dd>
              </div>
              <div className="rounded-xl bg-bone p-3 ring-1 ring-line/70">
                <dt className="text-[10px] uppercase tracking-[0.12em] text-stone">Needs coaching</dt>
                <dd className="mt-1 text-[18px] tabular-nums text-status-danger">{summary.needsCoaching}</dd>
              </div>
            </dl>

            {training.length === 0 ? (
              <V4Empty title="No training progress" body="This person has not started the onboarding curriculum." />
            ) : (
              <ul className="divide-y divide-line/70 overflow-hidden rounded-lg border border-line">
                {training.map((row) => (
                  <li key={row.exerciseId} className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]">
                    <span className="truncate text-ink">{row.exerciseId}</span>
                    <V4Chip tone={STATUS_TONE[row.status]}>{STATUS_LABEL[row.status]}</V4Chip>
                  </li>
                ))}
              </ul>
            )}
            <Link href="/team/training" className="inline-flex text-[12px] font-medium text-graphite hover:text-ink">
              Open training review →
            </Link>
          </div>
        )}
      </V4Panel>

      <V4Panel>
        <V4PanelHeader
          eyebrow="Corrections"
          title="Learned communication preferences"
          hint="Recorded from approved alternatives. Advisory writing guidance only."
        />
        {corrections.length === 0 ? (
          <div className="mt-3">
            <V4Empty title="No corrections recorded" body="Approved feedback with a preference becomes guidance here." />
          </div>
        ) : (
          <ul className="mt-3 space-y-2">
            {corrections.map((row) => (
              <li key={row.id} className="rounded-xl border border-line/70 bg-bone p-3">
                <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">{row.categoryLabel}</p>
                <p className="mt-1 whitespace-pre-wrap text-[12px] text-graphite">{row.preference}</p>
              </li>
            ))}
          </ul>
        )}
      </V4Panel>
    </div>
  )
}
