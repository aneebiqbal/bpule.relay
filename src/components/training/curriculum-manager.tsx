'use client'

/**
 * Manager curriculum workspace.
 *
 * Versions of the BD onboarding program: create a draft from the published
 * version, edit days/exercises/rubrics, publish. Publishing archives the
 * previous live version and never touches trainee progress — rows are matched
 * by stable exercise id, so they survive every version.
 */
import { useCallback, useEffect, useState } from 'react'
import { Loader2, Plus, Trash2 } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { V4Chip, V4Empty, V4Error, V4Panel, V4PanelHeader, V4Skeleton } from '@/components/v4/primitives'
import { TRAINING_CURRICULUM_KEY, type TrainingExerciseKind } from '@/lib/training/curriculum'
import {
  TRAINING_EXERCISE_KINDS,
  type CurriculumDay,
  type CurriculumExercise,
  type TrainingCurriculumContent,
} from '@/lib/training/curriculum-service'

interface CurriculumPayload {
  versions?: TrainingCurriculumContent[]
}

function clone(value: TrainingCurriculumContent): TrainingCurriculumContent {
  return JSON.parse(JSON.stringify(value)) as TrainingCurriculumContent
}

function formatDate(value: string | null): string {
  if (!value) return '—'
  const parsed = Date.parse(value)
  return Number.isFinite(parsed)
    ? new Date(parsed).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    : '—'
}

function statusTone(status: string): 'neutral' | 'warning' | 'success' {
  return status === 'published' ? 'success' : status === 'draft' ? 'warning' : 'neutral'
}

function defaultVersionId(versions: TrainingCurriculumContent[]): string | null {
  if (versions.length === 0) return null
  return (
    versions.find((entry) => entry.status === 'draft')?.id ??
    versions.find((entry) => entry.status === 'published')?.id ??
    versions[0].id
  )
}

/** Split a textarea into trimmed, non-empty lines. */
function lines(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

export function CurriculumManager({ preservedProgress }: { preservedProgress: number }) {
  const [versions, setVersions] = useState<TrainingCurriculumContent[] | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<TrainingCurriculumContent | null>(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch(
        `/api/team/training/curriculum?key=${encodeURIComponent(TRAINING_CURRICULUM_KEY)}`,
        { cache: 'no-store' },
      )
      const body = (await response.json().catch(() => ({}))) as CurriculumPayload & { error?: string }
      if (!response.ok) throw new Error(body.error ?? `Could not load the curriculum (${response.status}).`)
      const list = body.versions ?? []
      setVersions(list)
      setSelectedId((current) => (current && list.some((entry) => entry.id === current) ? current : defaultVersionId(list)))
      setDraft((current) => {
        if (current && list.some((entry) => entry.id === current.id)) {
          const fresh = list.find((entry) => entry.id === current.id)!
          return isSameVersion(current, fresh) ? current : fresh
        }
        const next = list.find((entry) => entry.id === defaultVersionId(list)) ?? null
        return next ? clone(next) : null
      })
      setDirty(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the curriculum.')
    } finally {
      setLoading(false)
    }
  }, [])

  // Data fetch on mount: the state update happens in the async callback,
  // not synchronously in the effect body.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load() }, [load])

  function select(entry: TrainingCurriculumContent) {
    setSelectedId(entry.id)
    setDraft(clone(entry))
    setDirty(false)
    setError(null)
  }

  function mutateSelected(mutator: (entry: TrainingCurriculumContent) => TrainingCurriculumContent) {
    if (!draft) return
    setDraft(mutator(clone(draft)))
    setDirty(true)
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something failed.')
    } finally {
      setBusy(false)
    }
  }

  async function callApi(url: string, init?: RequestInit) {
    const response = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init })
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>
    if (!response.ok) {
      throw new Error(typeof body.error === 'string' ? body.error : `Request failed (${response.status}).`)
    }
    return body
  }

  async function saveDay(dayId: string, patch: Record<string, unknown>) {
    if (!draft) return
    await run(async () => {
      const body = (await callApi(`/api/team/training/curriculum/${draft.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'day', dayId, patch }),
      })) as { day?: CurriculumDay }
      if (body.day) {
        mutateSelected((entry) => ({
          ...entry,
          days: entry.days.map((day) => ({ ...day, ...body.day, exercises: day.exercises })),
        }))
      }
    })
  }

  async function saveExercise(exerciseId: string, patch: Record<string, unknown>) {
    if (!draft) return
    await run(async () => {
      const body = (await callApi(`/api/team/training/curriculum/${draft.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'exercise', exerciseId, patch }),
      })) as { exercise?: CurriculumExercise }
      if (body.exercise) {
        mutateSelected((entry) => ({
          ...entry,
          days: entry.days.map((day) => ({
            ...day,
            exercises: day.exercises.map((exercise) =>
              exercise.id === body.exercise!.id ? { ...exercise, ...body.exercise! } : exercise,
            ),
          })),
        }))
      }
    })
  }

  async function addExercise(dayId: string, input: Record<string, unknown>) {
    if (!draft) return
    await run(async () => {
      const body = (await callApi(`/api/team/training/curriculum/${draft.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'addExercise', dayId, input }),
      })) as { exercise?: CurriculumExercise }
      if (body.exercise) {
        mutateSelected((entry) => ({
          ...entry,
          days: entry.days.map((day) =>
            day.id === dayId ? { ...day, exercises: [...day.exercises, body.exercise!] } : day,
          ),
        }))
      }
    })
  }

  async function removeExercise(exerciseId: string) {
    if (!draft) return
    await run(async () => {
      await callApi(`/api/team/training/curriculum/${draft.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'removeExercise', exerciseId }),
      })
      mutateSelected((entry) => ({
        ...entry,
        days: entry.days.map((day) => ({
          ...day,
          exercises: day.exercises.filter((exercise) => exercise.id !== exerciseId),
        })),
      }))
    })
  }

  async function newDraft() {
    await run(async () => {
      const body = (await callApi('/api/team/training/curriculum', {
        method: 'POST',
        body: JSON.stringify({}),
      })) as { curriculum?: TrainingCurriculumContent }
      if (body.curriculum) {
        await load()
        setSelectedId(body.curriculum.id)
        setDraft(clone(body.curriculum))
        setDirty(false)
      }
    })
  }

  async function publish() {
    if (!draft) return
    await run(async () => {
      await callApi(`/api/team/training/curriculum/${draft.id}/publish`, { method: 'POST' })
      await load()
    })
  }

  const busyLoading = loading && versions === null
  const editable = draft?.status === 'draft'
  // The last server-known snapshot of the selection; used to discard local edits.
  const serverSelected = versions?.find((entry) => entry.id === selectedId) ?? null

  return (
    <V4Panel>
      <V4PanelHeader
        eyebrow="Curriculum"
        title="Program versions"
        hint="Edits stay on a draft. Publishing supersedes the live version and preserves trainee progress."
        action={
          <Button variant="orange" size="sm" onClick={() => void newDraft()} disabled={busy}>
            <Plus className="size-3.5" aria-hidden />
            New draft
          </Button>
        }
      />

      <div className="mt-3 flex flex-wrap gap-2">
        <V4Chip tone="success">{preservedProgress} progress rows preserved</V4Chip>
        <V4Chip tone="neutral">{versions?.length ?? 0} versions</V4Chip>
        {dirty ? <V4Chip tone="warning">Unsaved changes</V4Chip> : null}
      </div>

      {error ? <div className="mt-3"><V4Error message={error} onRetry={() => void load()} /></div> : null}
      {busyLoading ? <div className="mt-4"><V4Skeleton variant="panel" /></div> : null}

      {!busyLoading && versions && versions.length === 0 ? (
        <div className="mt-4">
          <V4Empty
            title="No curriculum yet"
            body="Create a draft from the approved program to start editing."
          />
        </div>
      ) : null}

      {!busyLoading && versions && draft ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <ul className="space-y-1.5">
            {versions.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  onClick={() => select(entry)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left ring-1 transition-colors',
                    entry.id === selectedId
                      ? 'bg-bone-raised text-ink ring-line'
                      : 'text-graphite ring-transparent hover:bg-bone-raised hover:text-ink',
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-medium">v{entry.version}</span>
                    <span className="block text-[11px] text-stone">
                      {entry.days.length}d · {entry.days.reduce((n, day) => n + day.exercises.length, 0)}e · {formatDate(entry.updatedAt)}
                    </span>
                  </span>
                  <V4Chip tone={statusTone(entry.status)}>{entry.status}</V4Chip>
                </button>
              </li>
            ))}
          </ul>

          <div className="min-w-0 space-y-4">
            {draft.status !== 'draft' ? (
              <div className="rounded-xl bg-bone px-4 py-3 text-[13px] text-graphite ring-1 ring-line">
                This version is {draft.status}. Published and archived versions are read-only — create a
                draft to change the program.
              </div>
            ) : null}

            {draft.days.map((day) => (
              <DayEditor
                key={day.id}
                day={day}
                readOnly={!editable}
                busy={busy}
                onPatch={(patch) =>
                  mutateSelected((entry) => ({
                    ...entry,
                    days: entry.days.map((item) => (item.id === day.id ? { ...item, ...patch } : item)),
                  }))
                }
                onSave={(patch) => void saveDay(day.id, patch)}
                onSaveExercise={(exerciseId, patch) => void saveExercise(exerciseId, patch)}
                onAddExercise={(input) => void addExercise(day.id, input)}
                onRemoveExercise={(exerciseId) => void removeExercise(exerciseId)}
              />
            ))}
          </div>
        </div>
      ) : null}

      {!busyLoading && draft && editable ? (
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
          <Button
            variant="outline"
            size="sm"
            onClick={() => { if (serverSelected) select(serverSelected) }}
            disabled={busy || !dirty || !serverSelected}
          >
            Discard changes
          </Button>
          <Button variant="orange" size="sm" onClick={() => void publish()} disabled={busy}>
            {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
            Publish v{draft.version}
          </Button>
        </div>
      ) : null}
    </V4Panel>
  )
}

function isSameVersion(a: TrainingCurriculumContent, b: TrainingCurriculumContent): boolean {
  return a.updatedAt === b.updatedAt && a.status === b.status
}

interface DayEditorProps {
  day: TrainingCurriculumContent['days'][number]
  readOnly: boolean
  busy: boolean
  onPatch: (patch: Partial<TrainingCurriculumContent['days'][number]>) => void
  onSave: (patch: Record<string, unknown>) => void
  onSaveExercise: (exerciseId: string, patch: Record<string, unknown>) => void
  onAddExercise: (input: Record<string, unknown>) => void
  onRemoveExercise: (exerciseId: string) => void
}

function DayEditor({
  day,
  readOnly,
  busy,
  onPatch,
  onSave,
  onSaveExercise,
  onAddExercise,
  onRemoveExercise,
}: DayEditorProps) {
  const [saved, setSaved] = useState(false)

  function save() {
    onSave({
      title: day.title,
      summary: day.summary,
      skills: day.skills,
      durationMinutes: day.durationMinutes,
      day: day.day,
      position: day.position,
    })
    setSaved(true)
  }

  return (
    <section className="rounded-xl bg-bone px-4 py-3.5 ring-1 ring-line">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-stone">Day {day.day}</p>
          {readOnly ? (
            <p className="mt-1 text-[15px] font-medium text-ink">{day.title}</p>
          ) : (
            <Input
              aria-label={`Day ${day.day} title`}
              value={day.title}
              onChange={(event) => { onPatch({ title: event.target.value }); setSaved(false) }}
              className="mt-1"
            />
          )}
        </div>
        {!readOnly ? (
          <Button variant="outline" size="xs" onClick={save} disabled={busy}>
            {saved ? 'Saved' : 'Save day'}
          </Button>
        ) : null}
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className="text-[11px] text-stone">
          Summary
          {readOnly ? (
            <p className="mt-1 text-[13px] normal-case tracking-normal text-graphite">{day.summary || '—'}</p>
          ) : (
            <Textarea
              value={day.summary}
              onChange={(event) => { onPatch({ summary: event.target.value }); setSaved(false) }}
              rows={2}
              className="mt-1"
            />
          )}
        </label>
        <label className="text-[11px] text-stone">
          Skills (comma separated)
          {readOnly ? (
            <p className="mt-1 text-[13px] normal-case tracking-normal text-graphite">{day.skills.join(', ') || '—'}</p>
          ) : (
            <Input
              value={day.skills.join(', ')}
              onChange={(event) => {
                onPatch({ skills: event.target.value.split(',').map((skill) => skill.trim()).filter(Boolean) })
                setSaved(false)
              }}
              className="mt-1"
            />
          )}
        </label>
        <label className="text-[11px] text-stone">
          Duration (minutes)
          {readOnly ? (
            <p className="mt-1 text-[13px] normal-case tracking-normal text-graphite">{day.durationMinutes || '—'}</p>
          ) : (
            <Input
              type="number"
              min={0}
              value={day.durationMinutes}
              onChange={(event) => {
                const value = Number(event.target.value)
                onPatch({ durationMinutes: Number.isFinite(value) ? Math.max(0, value) : 0 })
                setSaved(false)
              }}
              className="mt-1"
            />
          )}
        </label>
        <label className="text-[11px] text-stone">
          Position
          {readOnly ? (
            <p className="mt-1 text-[13px] normal-case tracking-normal text-graphite">{day.position}</p>
          ) : (
            <Input
              type="number"
              min={0}
              value={day.position}
              onChange={(event) => {
                const value = Number(event.target.value)
                onPatch({ position: Number.isFinite(value) ? Math.max(0, value) : 0 })
                setSaved(false)
              }}
              className="mt-1"
            />
          )}
        </label>
      </div>

      <div className="mt-4 space-y-3">
        {day.exercises.map((exercise) => (
          <ExerciseEditor
            key={exercise.id}
            exercise={exercise}
            readOnly={readOnly}
            busy={busy}
            onPatch={(patch) =>
              onSaveExercise(exercise.id, patch)
            }
            onRemove={() => onRemoveExercise(exercise.id)}
          />
        ))}
        {!readOnly ? (
          <ExerciseEditor
            key={`new-${day.id}-${day.exercises.length}`}
            exercise={{
              id: `__new-${day.id}`,
              curriculumId: day.id,
              dayId: day.id,
              kind: 'practice',
              prompt: '',
              expectedPoints: [],
              rubric: [],
              position: day.exercises.length,
              status: 'published',
            }}
            readOnly={false}
            busy={busy}
            isNew
            onPatch={onAddExercise}
          />
        ) : null}
      </div>
    </section>
  )
}

interface ExerciseEditorProps {
  exercise: CurriculumExercise
  readOnly: boolean
  busy: boolean
  isNew?: boolean
  onPatch: (patch: Record<string, unknown>) => void
  onRemove?: () => void
}

function ExerciseEditor({ exercise, readOnly, busy, isNew, onPatch, onRemove }: ExerciseEditorProps) {
  const [kind, setKind] = useState<TrainingExerciseKind>(exercise.kind)
  const [prompt, setPrompt] = useState(exercise.prompt)
  const [expectedPoints, setExpectedPoints] = useState(exercise.expectedPoints.join('\n'))
  const [rubric, setRubric] = useState(exercise.rubric.join('\n'))
  const [position, setPosition] = useState(String(exercise.position))

  if (readOnly) {
    return (
      <div className="rounded-lg bg-surface px-3 py-2.5 ring-1 ring-line">
        <div className="flex items-start justify-between gap-3">
          <p className="text-[12px] font-medium text-ink">
            <span className="mr-1 font-mono text-[10px] text-stone">{exercise.id}</span>
            {exercise.kind}
          </p>
          <V4Chip tone="neutral">{exercise.status}</V4Chip>
        </div>
        <p className="mt-1.5 text-[12px] leading-relaxed text-graphite">{exercise.prompt}</p>
        {exercise.expectedPoints.length > 0 ? (
          <ul className="mt-1.5 space-y-0.5 text-[11px] text-stone">
            {exercise.expectedPoints.map((point) => <li key={point}>· {point}</li>)}
          </ul>
        ) : null}
      </div>
    )
  }

  return (
    <div className="rounded-lg bg-surface px-3 py-2.5 ring-1 ring-line">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[10px] text-stone">{isNew ? 'new exercise' : exercise.id}</span>
        <Select
          aria-label="Exercise kind"
          value={kind}
          onChange={(event) => setKind(event.target.value as TrainingExerciseKind)}
          className="h-7 w-auto min-w-[8rem] text-[12px]"
        >
          {TRAINING_EXERCISE_KINDS.map((option) => <option key={option} value={option}>{option}</option>)}
        </Select>
        <label className="flex items-center gap-1 text-[11px] text-stone">
          Pos
          <Input
            type="number"
            min={0}
            value={position}
            onChange={(event) => setPosition(event.target.value)}
            className="h-7 w-16 px-1.5 text-[12px]"
          />
        </label>
        <div className="ml-auto flex items-center gap-1.5">
          {onRemove ? (
            <button
              type="button"
              onClick={onRemove}
              disabled={busy}
              aria-label="Remove exercise"
              className="flex size-7 items-center justify-center rounded-lg text-stone transition-colors hover:bg-status-danger/10 hover:text-status-danger disabled:opacity-50"
            >
              <Trash2 className="size-3.5" aria-hidden />
            </button>
          ) : null}
          <Button
            variant="outline"
            size="xs"
            disabled={busy || (isNew && !prompt.trim())}
            onClick={() =>
              onPatch({
                kind,
                prompt,
                expectedPoints: lines(expectedPoints),
                rubric: lines(rubric),
                position: Math.max(0, Number(position) || 0),
                ...(isNew ? {} : {}),
              })
            }
          >
            {isNew ? 'Add exercise' : 'Save'}
          </Button>
        </div>
      </div>
      <Textarea
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
        rows={isNew ? 2 : 3}
        placeholder="Exercise prompt…"
        className="mt-2"
      />
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <label className="text-[11px] text-stone">
          Expected points (one per line)
          <Textarea
            value={expectedPoints}
            onChange={(event) => setExpectedPoints(event.target.value)}
            rows={3}
            className="mt-1"
          />
        </label>
        <label className="text-[11px] text-stone">
          Rubric (one per line)
          <Textarea
            value={rubric}
            onChange={(event) => setRubric(event.target.value)}
            rows={3}
            className="mt-1"
          />
        </label>
      </div>
    </div>
  )
}
