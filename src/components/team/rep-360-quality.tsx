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
import { OpsChip, OpsEmpty, OpsPanel, OpsPanelHeader, OpsSegmented, type OpsTone } from '@/components/ops/kit'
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

const STATUS_TONE: Record<TrainingProgressRow['status'], OpsTone> = {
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
    <div className="space-y-4">
      <OpsPanel>
        <OpsPanelHeader
          eyebrow="Quality"
          title={`${repName} — flags, reviews & coaching`}
          hint="Human-preference signals and their reviews. Outcomes stay with the lead."
          action={
            <OpsSegmented
              size="sm"
              label="Quality section"
              value={tab}
              onChange={setTab}
              options={[
                { value: 'flags', label: `Flags ${feedback.length}` },
                { value: 'training', label: `Training ${summary.passed}/${summary.total || 0}` },
              ]}
            />
          }
        />

        {tab === 'flags' ? (
          <div className="mt-4">
            {feedback.length === 0 ? (
              <OpsEmpty title="No weak-message flags" body="Flags raised by this person or their manager appear here for review." />
            ) : (
              <>
                <p className="mb-3 text-[12px] text-ops-stone">
                  {open} awaiting review · {feedback.length - open} reviewed
                </p>
                <ManagerFeedbackReview items={feedback} />
              </>
            )}
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { label: 'Exercises', value: summary.total, tone: 'neutral' as OpsTone },
                { label: 'Passed', value: summary.passed, tone: 'success' as OpsTone },
                { label: 'Awaiting review', value: summary.submitted, tone: 'warning' as OpsTone },
                { label: 'Needs coaching', value: summary.needsCoaching, tone: 'danger' as OpsTone },
              ].map((item) => (
                <div key={item.label} className="rounded-xl bg-ops-surface px-3 py-2.5 ring-1 ring-ops-line">
                  <dt className="text-[10px] uppercase tracking-[0.12em] text-ops-stone">{item.label}</dt>
                  <dd
                    className={
                      'mt-1 text-[18px] font-medium tabular-nums ' +
                      (item.tone === 'success'
                        ? 'text-ops-success'
                        : item.tone === 'warning'
                          ? 'text-ops-warning'
                          : item.tone === 'danger'
                            ? 'text-ops-danger'
                            : 'text-ops-ink')
                    }
                  >
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>

            {training.length === 0 ? (
              <OpsEmpty title="No training progress" body="This person has not started the onboarding curriculum." />
            ) : (
              <ul className="divide-y divide-ops-line/70 overflow-hidden rounded-lg bg-ops-surface ring-1 ring-ops-line">
                {training.map((row) => (
                  <li key={row.exerciseId} className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]">
                    <span className="truncate text-ops-ink">{row.exerciseId}</span>
                    <OpsChip tone={STATUS_TONE[row.status]}>{STATUS_LABEL[row.status]}</OpsChip>
                  </li>
                ))}
              </ul>
            )}
            <Link href="/team/training" className="inline-flex text-[12px] font-medium text-ops-graphite hover:text-ops-ink">
              Open training review →
            </Link>
          </div>
        )}
      </OpsPanel>

      <OpsPanel>
        <OpsPanelHeader
          eyebrow="Corrections"
          title="Learned communication preferences"
          hint="Recorded from approved alternatives. Advisory writing guidance only."
        />
        {corrections.length === 0 ? (
          <div className="mt-3">
            <OpsEmpty title="No corrections recorded" body="Approved feedback with a preference becomes guidance here." />
          </div>
        ) : (
          <ul className="mt-3 space-y-2">
            {corrections.map((row) => (
              <li key={row.id} className="rounded-xl bg-ops-surface p-3 ring-1 ring-ops-line">
                <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">{row.categoryLabel}</p>
                <p className="mt-1 whitespace-pre-wrap text-[12px] text-ops-graphite">{row.preference}</p>
              </li>
            ))}
          </ul>
        )}
      </OpsPanel>
    </div>
  )
}