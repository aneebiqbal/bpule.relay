'use client'

/**
 * BD onboarding workspace — the eight-day program, grounded in real Relay
 * workflows. A trainee reads, answers and submits; a manager scores. The
 * trainee can never pass themselves.
 */
import { useMemo, useState } from 'react'
import { CheckCircle2, Loader2, Send } from 'lucide-react'
import { V4Panel, V4Chip, V4Eyebrow } from '@/components/v4/primitives'
import type { TrainingDay, TrainingExercise } from '@/lib/training/curriculum'
import type { TrainingProgressEventRow, TrainingStatus } from '@/lib/training/service'

export interface TrainingWorkspaceProps {
  version: string
  days: TrainingDay[]
  progress: Array<{
    day: TrainingDay
    exercises: Array<{
      id: string
      status: TrainingStatus
      score: number | null
      answer: string | null
      feedback?: string | null
      reviewedBy?: string | null
      submissions?: number
      verifiedAt?: string | null
      history?: TrainingProgressEventRow[]
    }>
  }>
}

const STATUS_LABEL: Record<TrainingStatus, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  submitted: 'Submitted',
  passed: 'Passed',
  needs_coaching: 'Needs coaching',
}

const STATUS_TONE: Record<TrainingStatus, 'neutral' | 'warning' | 'success' | 'danger' | 'info'> = {
  not_started: 'neutral',
  in_progress: 'warning',
  submitted: 'info',
  passed: 'success',
  needs_coaching: 'danger',
}

export function TrainingWorkspace({ version, days, progress }: TrainingWorkspaceProps) {
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [openDay, setOpenDay] = useState<number>(1)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const progressByExercise = useMemo(() => {
    const map = new Map<string, (typeof progress)[number]['exercises'][number]>()
    for (const entry of progress) {
      for (const exercise of entry.exercises) map.set(exercise.id, exercise)
    }
    return map
  }, [progress])

  const submitted = useMemo(
    () => [...progressByExercise.values()].filter((row) => row.status === 'submitted' || row.status === 'passed').length,
    [progressByExercise],
  )
  const passed = useMemo(
    () => [...progressByExercise.values()].filter((row) => row.status === 'passed').length,
    [progressByExercise],
  )

  async function submit(exerciseId: string) {
    setBusy(exerciseId)
    setError(null)
    try {
      const response = await fetch('/api/training/progress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          exerciseId,
          status: 'submitted',
          answer: answers[exerciseId] ?? '',
        }),
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error ?? 'Could not submit the exercise.')
      }
      window.location.reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit the exercise.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <V4Chip tone="neutral">v {version}</V4Chip>
        <V4Chip tone="info">{days.length} days</V4Chip>
        <V4Chip tone="warning">{submitted} submitted</V4Chip>
        <V4Chip tone="success">{passed} passed</V4Chip>
      </div>

      {error ? (
        <div className="rounded-xl bg-status-danger/10 px-4 py-3 text-[13px] text-status-danger ring-1 ring-status-danger/20">
          {error}
        </div>
      ) : null}

      {days.map((day) => {
        const entry = progress.find((item) => item.day.id === day.id)
        const dayExercises = entry?.exercises ?? day.exercises.map((exercise) => ({
          id: exercise.id,
          status: 'not_started' as TrainingStatus,
          score: null,
          answer: null,
        }))
        const dayPassed = dayExercises.filter((exercise) => exercise.status === 'passed').length
        const open = openDay === day.day
        return (
          <V4Panel key={day.id}>
            <button
              type="button"
              onClick={() => setOpenDay(open ? 0 : day.day)}
              className="flex w-full items-center justify-between gap-3 text-left"
              aria-expanded={open}
            >
              <div>
                <V4Eyebrow>Day {day.day}</V4Eyebrow>
                <p className="mt-1 text-[15px] font-medium text-ink">{day.title}</p>
                <p className="mt-0.5 text-[12px] text-graphite">{day.summary}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="font-mono text-[11px] text-stone">{dayPassed}/{dayExercises.length}</span>
                <V4Chip tone={dayPassed === dayExercises.length ? 'success' : 'neutral'}>
                  {dayPassed === dayExercises.length ? 'Done' : 'Open'}
                </V4Chip>
              </div>
            </button>

            {open ? (
              <div className="mt-4 space-y-4 border-t border-line pt-4">
                <div className="flex flex-wrap gap-1.5">
                  {day.skills.map((skill) => (
                    <span key={skill} className="rounded-full bg-bone px-2.5 py-1 text-[10px] uppercase tracking-[0.14em] text-graphite ring-1 ring-line">
                      {skill}
                    </span>
                  ))}
                  <span className="rounded-full bg-bone px-2.5 py-1 text-[10px] uppercase tracking-[0.14em] text-graphite ring-1 ring-line">
                    {day.durationMinutes} min
                  </span>
                </div>

                {day.exercises.map((exercise: TrainingExercise) => {
                  const row = progressByExercise.get(exercise.id)
                  const status = row?.status ?? 'not_started'
                  const value = answers[exercise.id] ?? row?.answer ?? ''
                  return (
                    <div key={exercise.id} id={`exercise-${exercise.id}`} className="rounded-xl bg-bone px-4 py-3 ring-1 ring-line">
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-[13px] font-medium text-ink">
                          <span className="mr-1.5 font-mono text-[11px] text-stone">{exercise.id}</span>
                          {exercise.kind}
                        </p>
                        <V4Chip tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</V4Chip>
                      </div>
                      <p className="mt-2 text-[13px] leading-relaxed text-ink/85">{exercise.prompt}</p>
                      <ul className="mt-2 space-y-0.5 text-[12px] text-graphite">
                        {exercise.expectedPoints.map((point) => <li key={point}>· {point}</li>)}
                      </ul>

                      {status === 'needs_coaching' && (
                        <p className="mt-2 rounded-md bg-status-danger/10 px-2.5 py-1.5 text-[11px] font-medium text-status-danger ring-1 ring-status-danger/20">
                          Your manager assigned a correction here. Rewrite the answer and submit it — they will verify the improvement.
                        </p>
                      )}

                      {row?.feedback ? (
                        <p className="mt-2 whitespace-pre-wrap rounded-md bg-surface px-2.5 py-1.5 text-[12px] leading-relaxed text-graphite ring-1 ring-line">
                          <span className="font-medium text-ink">Manager feedback:</span> {row.feedback}
                        </p>
                      ) : null}

                      {status !== 'passed' ? (
                        <div className="mt-3 space-y-2">
                          <textarea
                            value={value}
                            onChange={(event) => setAnswers((prev) => ({ ...prev, [exercise.id]: event.target.value }))}
                            rows={3}
                            placeholder={status === 'needs_coaching' ? 'Write your corrected answer here…' : 'Write your answer here…'}
                            className="w-full rounded-lg bg-surface px-3 py-2 text-[13px] text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-orange"
                          />
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] text-stone">
                              {row?.score !== null && row?.score !== undefined
                                ? `Manager score: ${row.score}/100`
                                : status === 'needs_coaching'
                                  ? `Correction ${(row?.submissions ?? 0) + 1} of this exercise`
                                  : 'Awaiting manager review'}
                            </span>
                            <button
                              type="button"
                              onClick={() => submit(exercise.id)}
                              disabled={busy !== null || !value.trim()}
                              className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-opacity hover:opacity-90 disabled:opacity-40"
                            >
                              {busy === exercise.id ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                              {status === 'needs_coaching' ? 'Submit correction' : 'Submit'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-status-success">
                          <CheckCircle2 className="size-3.5" aria-hidden="true" />
                          <span>Passed{row?.verifiedAt ? ' — improvement verified by your manager' : ''}.</span>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            ) : null}
          </V4Panel>
        )
      })}
    </div>
  )
}
