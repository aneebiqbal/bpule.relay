/**
 * V10 editable, versioned BD onboarding curriculum.
 *
 * Pure/structural rules plus service behaviour against a stateful fake
 * DbClient — the same injection style as tests/v9-company-knowledge.test.ts.
 * The guarantee under test: publishing a new version never orphans trainee
 * progress, because rows are matched by stable exercise id (`d1-e1`).
 */
import { describe, expect, it } from 'vitest'
import {
  TRAINING_CURRICULUM_KEY,
  TRAINING_CURRICULUM_VERSION,
  type TrainingDay,
} from '@/lib/training/curriculum'
import {
  addExercise,
  createCurriculumVersion,
  getPublishedCurriculum,
  publishCurriculum,
  removeExercise,
  toTrainingDays,
  updateExercise,
  type TrainingCurriculumContent,
} from '@/lib/training/curriculum-service'
import { projectRepReadiness, type TrainingProgressRow } from '@/lib/training/service'

type Row = Record<string, unknown>

const NOW = '2026-12-11T00:00:00.000Z'

function curriculumRow(overrides: Partial<Row> = {}): Row {
  return {
    id: 'curr-1',
    organization_id: 'org-a',
    key: TRAINING_CURRICULUM_KEY,
    version: 1,
    status: 'published',
    title: 'BD onboarding',
    summary: 'Eight days.',
    published_at: NOW,
    published_by: 'rep-admin',
    created_by: 'rep-admin',
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  }
}

function dayRow(overrides: Partial<Row> = {}): Row {
  return {
    id: 'day-1',
    curriculum_id: 'curr-1',
    day: 1,
    title: 'Company, services and Relay',
    summary: 'Who we are.',
    skills: ['positioning'],
    duration_minutes: 45,
    position: 1,
    ...overrides,
  }
}

function exerciseRow(overrides: Partial<Row> = {}): Row {
  return {
    id: 'd1-e1',
    curriculum_id: 'curr-1',
    day_id: 'day-1',
    kind: 'reading',
    prompt: 'Original prompt.',
    expected_points: ['Point one'],
    rubric: [],
    position: 1,
    status: 'published',
    ...overrides,
  }
}

/** Minimal PostgREST-shaped stateful fake for the curriculum tables. */
function fakeDb(
  seed: { curricula?: Row[]; days?: Row[]; exercises?: Row[] } = {},
) {
  const tables: Record<string, Row[]> = {
    training_curricula: seed.curricula ?? [],
    training_curriculum_days: seed.days ?? [],
    training_curriculum_exercises: seed.exercises ?? [],
  }
  let sequence = 1

  function builder(table: string) {
    const filters: Array<{ op: string; column: string; value: unknown }> = []
    const orders: Array<{ column: string; ascending: boolean }> = []
    let limitCount: number | null = null
    let returning = false
    let insertPayload: Row | Row[] | null = null
    let updatePayload: Row | null = null
    let deleteMode = false

    const matches = (row: Row) =>
      filters.every((filter) => {
        if (filter.op === 'eq') return row[filter.column] === filter.value
        if (filter.op === 'neq') return row[filter.column] !== filter.value
        if (filter.op === 'in') return (filter.value as unknown[]).includes(row[filter.column])
        return true
      })

    const collect = () => {
      let rows = tables[table].filter(matches)
      rows = [...rows].sort((a, b) => {
        for (const order of orders) {
          const av = a[order.column]
          const bv = b[order.column]
          if (typeof av === 'number' && typeof bv === 'number') {
            if (av !== bv) return order.ascending ? av - bv : bv - av
            continue
          }
          const as = String(av ?? '')
          const bs = String(bv ?? '')
          if (as !== bs) return order.ascending ? as.localeCompare(bs) : bs.localeCompare(as)
        }
        return 0
      })
      return limitCount == null ? rows : rows.slice(0, limitCount)
    }

    const execute = (): { data: Row[]; error: null } => {
      if (insertPayload) {
        const payloads = Array.isArray(insertPayload) ? insertPayload : [insertPayload]
        const rows = payloads.map((payload) => ({
          created_at: NOW,
          updated_at: NOW,
          ...payload,
          ...(payload.id ? {} : { id: `fake-${sequence++}` }),
        }))
        tables[table].push(...rows)
        return { data: returning ? rows : [], error: null }
      }
      if (updatePayload) {
        const rows = collect().map((row) => ({ ...row, ...updatePayload }))
        for (let index = 0; index < tables[table].length; index += 1) {
          if (matches(tables[table][index])) {
            tables[table][index] = { ...tables[table][index], ...updatePayload }
          }
        }
        return { data: returning ? rows : [], error: null }
      }
      if (deleteMode) {
        tables[table] = tables[table].filter((row) => !matches(row))
        return { data: [], error: null }
      }
      return { data: collect(), error: null }
    }

    const chain: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'neq', 'in', 'order', 'limit', 'insert', 'update', 'delete']) {
      chain[method] = (...args: unknown[]) => {
        if (method === 'select') returning = true
        else if (method === 'eq') filters.push({ op: 'eq', column: args[0] as string, value: args[1] })
        else if (method === 'neq') filters.push({ op: 'neq', column: args[0] as string, value: args[1] })
        else if (method === 'in') filters.push({ op: 'in', column: args[0] as string, value: args[1] })
        else if (method === 'order') {
          orders.push({ column: args[0] as string, ascending: (args[1] as { ascending?: boolean })?.ascending !== false })
        } else if (method === 'limit') limitCount = args[0] as number
        else if (method === 'insert') insertPayload = args[0] as Row | Row[]
        else if (method === 'update') updatePayload = args[0] as Row
        else if (method === 'delete') deleteMode = true
        return chain
      }
    }
    chain.single = async () => {
      const result = execute()
      if (result.data.length !== 1) return { data: null, error: { message: 'expected one row' } }
      return { data: result.data[0], error: null }
    }
    chain.maybeSingle = async () => {
      const result = execute()
      return { data: result.data[0] ?? null, error: null }
    }
    chain.then = (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) =>
      Promise.resolve(execute()).then(resolve, reject)
    return chain
  }

  return { client: { from: builder } as never, tables }
}

function progressRow(
  exerciseId: string,
  status: TrainingProgressRow['status'],
  curriculumVersion: string | null = TRAINING_CURRICULUM_VERSION,
): TrainingProgressRow {
  return {
    exerciseId,
    status,
    score: status === 'passed' ? 90 : null,
    answer: null,
    feedback: null,
    reviewedBy: null,
    completedAt: null,
    curriculumVersion,
  }
}

describe('training curriculum versioning', () => {
  it('copies the published version into a new draft with the same stable exercise ids', async () => {
    const db = fakeDb({
      curricula: [curriculumRow()],
      days: [dayRow()],
      exercises: [exerciseRow()],
    })

    const draft = await createCurriculumVersion(db.client, 'org-a', 'rep-manager')

    expect(draft.version).toBe(2)
    expect(draft.status).toBe('draft')
    expect(draft.days[0].exercises[0].id).toBe('d1-e1')
    expect(db.tables.training_curricula).toHaveLength(2)
    expect(db.tables.training_curriculum_days).toHaveLength(2)
    expect(db.tables.training_curriculum_exercises).toHaveLength(2)
  })

  it('publishes one version and archives the previous published one', async () => {
    const db = fakeDb({
      curricula: [
        curriculumRow(),
        curriculumRow({ id: 'curr-2', version: 2, status: 'draft', published_at: null, published_by: null }),
      ],
      days: [dayRow(), dayRow({ id: 'day-2', curriculum_id: 'curr-2' })],
      exercises: [exerciseRow(), exerciseRow({ id: 'd1-e1', curriculum_id: 'curr-2', day_id: 'day-2' })],
    })

    const published = await publishCurriculum(db.client, 'org-a', 'curr-2', 'rep-manager')
    expect(published.status).toBe('published')
    expect(published.version).toBe(2)

    const statuses = db.tables.training_curricula.map((row) => [row.version, row.status])
    expect(statuses).toContainEqual([1, 'archived'])
    expect(statuses).toContainEqual([2, 'published'])

    const live = await getPublishedCurriculum(db.client, 'org-a')
    expect(live?.version).toBe(2)
  })

  it('rejects edits to a published version', async () => {
    const db = fakeDb({
      curricula: [curriculumRow()],
      days: [dayRow()],
      exercises: [exerciseRow()],
    })
    await expect(
      updateExercise(db.client, 'org-a', 'curr-1', 'd1-e1', { prompt: 'Nope.' }),
    ).rejects.toThrow('TRAINING_CURRICULUM_NOT_DRAFT')
  })
})

describe('progress preservation across versions', () => {
  it('counts a row from an older curriculum version while its stable exercise id exists', async () => {
    const db = fakeDb({
      curricula: [curriculumRow()],
      days: [dayRow()],
      exercises: [exerciseRow(), exerciseRow({ id: 'd1-e2', position: 2, prompt: 'Second.' })],
    })
    const published = await getPublishedCurriculum(db.client, 'org-a')
    expect(published).not.toBeNull()
    const days = toTrainingDays(published as TrainingCurriculumContent)

    const readiness = projectRepReadiness(
      [progressRow('d1-e1', 'passed', 'bd-onboarding-v0-old')],
      days,
    )

    expect(readiness.passed).toBe(1)
    expect(readiness.total).toBe(2)
    expect(readiness.weakDays).toEqual([1])
  })

  it('keeps progress when an exercise is edited and the version republished', async () => {
    const db = fakeDb({
      curricula: [curriculumRow()],
      days: [dayRow()],
      exercises: [exerciseRow()],
    })

    const draft = await createCurriculumVersion(db.client, 'org-a', 'rep-manager')
    const draftDay = draft.days[0]
    const edited = await updateExercise(db.client, 'org-a', draft.id, 'd1-e1', {
      prompt: 'Edited prompt.',
      rubric: ['Names the capability'],
    })
    expect(edited.id).toBe('d1-e1')
    expect(edited.prompt).toBe('Edited prompt.')

    await publishCurriculum(db.client, 'org-a', draft.id, 'rep-manager')
    const live = await getPublishedCurriculum(db.client, 'org-a')
    const days = toTrainingDays(live as TrainingCurriculumContent)

    // The exercise id survived the edit; the old row still counts.
    expect(days[0].exercises[0].id).toBe('d1-e1')
    expect(days[0].exercises[0].prompt).toBe('Edited prompt.')
    const readiness = projectRepReadiness(
      [progressRow('d1-e1', 'passed', 'bd-onboarding-v1-2026-12-09')],
      days,
    )
    expect(readiness.passed).toBe(1)
    expect(readiness.weakDays).toEqual([])
  })

  it('adds an exercise without disturbing existing ids and drops orphans on removal', async () => {
    const db = fakeDb({
      curricula: [curriculumRow()],
      days: [dayRow()],
      exercises: [exerciseRow()],
    })

    const draft = await createCurriculumVersion(db.client, 'org-a', 'rep-manager')
    const added = await addExercise(db.client, 'org-a', draft.days[0].id, {
      kind: 'quiz',
      prompt: 'New exercise.',
      expectedPoints: ['Answers'],
    })
    expect(added.id).toBe('d1-e2')
    expect(added.position).toBe(0)

    await removeExercise(db.client, 'org-a', draft.id, 'd1-e1')
    await publishCurriculum(db.client, 'org-a', draft.id, 'rep-manager')
    const live = await getPublishedCurriculum(db.client, 'org-a')
    const days = toTrainingDays(live as TrainingCurriculumContent)

    expect(days[0].exercises.map((exercise) => exercise.id)).toEqual(['d1-e2'])
    const readiness = projectRepReadiness(
      [progressRow('d1-e1', 'passed'), progressRow('d1-e2', 'passed')],
      days,
    )
    expect(readiness.passed).toBe(1)
  })
})

describe('toTrainingDays', () => {
  it('maps published DB content onto the static day shape', () => {
    const content = {
      id: 'curr-9',
      organizationId: 'org-a',
      key: TRAINING_CURRICULUM_KEY,
      version: 9,
      status: 'published',
      title: 'BD onboarding',
      summary: '',
      publishedAt: null,
      publishedBy: null,
      createdBy: null,
      createdAt: NOW,
      updatedAt: NOW,
      days: [
        {
          id: 'day-uuid',
          curriculumId: 'curr-9',
          day: 1,
          title: 'Day one',
          summary: 'Summary',
          skills: ['research'],
          durationMinutes: 30,
          position: 1,
          exercises: [
            {
              id: 'd1-e1',
              curriculumId: 'curr-9',
              dayId: 'day-uuid',
              kind: 'reading' as const,
              prompt: 'Prompt',
              expectedPoints: ['Point'],
              rubric: [],
              position: 1,
              status: 'published' as const,
            },
          ],
        },
      ],
    } as TrainingCurriculumContent

    const days: TrainingDay[] = toTrainingDays(content)
    expect(days[0].id).toBe('day-1')
    expect(days[0].exercises[0]).toEqual({
      id: 'd1-e1',
      kind: 'reading',
      prompt: 'Prompt',
      expectedPoints: ['Point'],
    })
  })
})
