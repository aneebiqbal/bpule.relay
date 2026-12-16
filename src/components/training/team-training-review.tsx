'use client'

/**
 * Manager review for the BD onboarding program.
 *
 * A score is never self-assigned: the trainee submits, the manager scores here.
 * The review is bounded and reversible — a manager can change a score, add
 * feedback, or mark an exercise as needing coaching.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from 'cn'
import { V4Chip } from '@/components/v4/primitives'
import type { TrainingStatus } from '@/lib/training/service'

interface ReviewExercise {
  id: string
  kind: string
  prompt: string
  status: TrainingStatus
  score: number | null
  answer: string | null
  feedback?: string | null
  reviewedBy?: string | null
  submissions?: number
  verifiedAt?: string | null
  hasCoaching?: boolean
}

interface ReviewDay {
  day: number
  title: string
  exercises: ReviewExercise[]
}

interface ReviewPayload {
  repId: string
  name: string
  readiness: { pct: number; passed: number; submitted: number; needsCoaching: number; weakDays: number[] }
  days: ReviewDay[]
}

/** One label authority for both the trainee workspace and the manager review. */
const STATUS_LABEL: Record<TrainingStatus, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  submitted: 'Submitted',
  passed: 'Passed',
  needs_coaching: 'Needs coaching',
}

export function TeamTrainingReview({ team }: { team: Array<{ repId: string; name: string }> }) {
  const [selected, setSelected] = useState<string>(team[0]?.repId ?? '')
  const [data, setData] = useState<ReviewPayload | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async (repId: string) => {
    if (!repId) return
    // Drop the previous rep's rows first: switching reps must not keep stale
    // review state (score/status inputs initialise from the row they mount on).
    setData(null)
    setLoading(true)
    setError(null)
    try {
      const response = await fetch(`/api/team/training/${repId}`)
      if (!response.ok) throw new Error('Could not load this rep.')
      setData((await response.json()) as ReviewPayload)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load this rep.')
    } finally {
      setLoading(false)
    }
  }, [])

  // Data fetch on rep change: the state update happens in the async callback,
  // not synchronously in the effect body.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(selected) }, [selected, load])

  const weakSet = useMemo(() => new Set(data?.readiness.weakDays ?? []), [data])

  async function review(exerciseId: string, payload: { score: number | null; feedback: string; status: TrainingStatus }) {
    if (!selected) return
    setBusy(exerciseId)
    setError(null)
    try {
      const response = await fetch('/api/training/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repId: selected, exerciseId, ...payload }),
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error ?? 'Could not save the review.')
      }
      await load(selected)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the review.')
    } finally {
      setBusy(null)
    }
  }

  if (team.length === 0) return null

  return (
    <div className="mt-4 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {team.map((rep) => (
          <button
            key={rep.repId}
            type="button"
            onClick={() => setSelected(rep.repId)}
            className={cn(
              'rounded-full px-3 py-1.5 text-[12px] font-medium ring-1 transition-colors',
              selected === rep.repId ? 'bg-ink text-bone ring-ink' : 'bg-bone text-graphite ring-line hover:text-ink',
            )}
          >
            {rep.name}
          </button>
        ))}
      </div>

      {loading ? <p className="inline-flex items-center gap-2 text-[13px] text-graphite"><Loader2 className="size-3.5 animate-spin" /> Loading…</p> : null}
      {error ? <p className="rounded-xl bg-status-danger/10 px-3 py-2 text-[13px] text-status-danger ring-1 ring-status-danger/20">{error}</p> : null}

      {data ? (
        <div key={selected} className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <V4Chip tone="info">{data.readiness.pct}% passed</V4Chip>
            <V4Chip tone="warning">{data.readiness.submitted} submitted</V4Chip>
            <V4Chip tone={data.readiness.needsCoaching > 0 ? 'danger' : 'neutral'}>
              {data.readiness.needsCoaching} needs coaching
            </V4Chip>
          </div>

          {data.days.map((day) => (
            <div key={day.day} className="rounded-xl bg-bone px-4 py-3 ring-1 ring-line">
              <div className="flex items-center justify-between gap-3">
                <p className="text-[13px] font-medium text-ink">Day {day.day} · {day.title}</p>
                {weakSet.has(day.day) ? <V4Chip tone="warning">weak</V4Chip> : <V4Chip tone="success">clear</V4Chip>}
              </div>
              <div className="mt-3 space-y-3">
                {day.exercises.map((exercise) => (
                  <ReviewRow
                    key={`${selected}:${exercise.id}`}
                    exercise={exercise}
                    busy={busy === exercise.id}
                    onReview={review}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function ReviewRow({
  exercise,
  busy,
  onReview,
}: {
  exercise: ReviewExercise
  busy: boolean
  onReview: (exerciseId: string, payload: { score: number | null; feedback: string; status: TrainingStatus }) => void
}) {
  const [score, setScore] = useState<string>(exercise.score === null ? '' : String(exercise.score))
  const [feedback, setFeedback] = useState('')
  const [status, setStatus] = useState<TrainingStatus>(exercise.status)

  return (
    <div className="rounded-lg bg-surface px-3 py-2.5 ring-1 ring-line">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[12px] font-medium text-ink">
          <span className="mr-1 font-mono text-[10px] text-stone">{exercise.id}</span>
          {exercise.prompt}
        </p>
        <V4Chip tone={exercise.status === 'passed' ? 'success' : exercise.status === 'needs_coaching' ? 'danger' : 'neutral'}>
          {STATUS_LABEL[exercise.status] ?? exercise.status}
        </V4Chip>
      </div>
      {exercise.status === 'submitted' && exercise.hasCoaching ? (
        <p className="mt-1.5 rounded-md bg-status-warning/10 px-2.5 py-1.5 text-[11px] font-medium text-status-warning ring-1 ring-status-warning/20">
          Correction submitted — verify the improvement against the approved alternative, then set Passed.
        </p>
      ) : null}
      {exercise.verifiedAt ? (
        <p className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-status-success/10 px-2.5 py-1.5 text-[11px] font-medium text-status-success ring-1 ring-status-success/20">
          Improvement verified
        </p>
      ) : null}
      {exercise.answer ? (
        <p className="mt-1.5 whitespace-pre-wrap text-[12px] text-graphite">{exercise.answer}</p>
      ) : null}
      {exercise.feedback ? (
        <p className="mt-1.5 whitespace-pre-wrap text-[12px] text-stone">Last feedback: {exercise.feedback}</p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="text-[11px] text-stone">
          Score (0–100)
          <input
            type="number"
            min={0}
            max={100}
            value={score}
            onChange={(event) => setScore(event.target.value)}
            className="ml-1 w-20 rounded-md bg-bone px-2 py-1 text-[12px] text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-orange"
          />
        </label>
        <input
          type="text"
          value={feedback}
          onChange={(event) => setFeedback(event.target.value)}
          placeholder="Feedback for the rep…"
          className="min-w-0 flex-1 rounded-md bg-bone px-2 py-1 text-[12px] text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-orange"
        />
        <select
          value={status}
          onChange={(event) => setStatus(event.target.value as TrainingStatus)}
          className="rounded-md bg-bone px-2 py-1 text-[12px] text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-orange"
        >
          {Object.entries(STATUS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button
          type="button"
          disabled={busy}
          onClick={() => onReview(exercise.id, {
            score: score === '' ? null : Math.max(0, Math.min(100, Number(score))),
            feedback,
            status,
          })}
          className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
          Save review
        </button>
      </div>
    </div>
  )
}
