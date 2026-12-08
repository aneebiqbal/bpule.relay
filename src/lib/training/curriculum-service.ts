/**
 * Editable, versioned BD onboarding curriculum.
 *
 * Content is per-org and versioned like company knowledge: a manager edits a
 * draft, publishing supersedes the previous published version, and archived
 * versions stay readable. Exercise ids are stable (`d1-e1`), so a trainee's
 * progress keeps counting while that id still exists in the published
 * curriculum — see `projectRepReadiness` in `service.ts`.
 *
 * Deterministic. Every method scopes by organization_id, so a cross-tenant id
 * resolves to "not found" rather than leaking another org's program.
 */
import type { DbClient } from '@/lib/db/types'
import {
  TRAINING_CURRICULUM_KEY,
  type TrainingDay,
  type TrainingExerciseKind,
} from './curriculum'

export const TRAINING_EXERCISE_KINDS = [
  'reading',
  'practice',
  'scenario',
  'quiz',
  'assessment',
] as const

export const TRAINING_CURRICULUM_STATUSES = ['draft', 'published', 'archived'] as const
export type TrainingCurriculumStatus = (typeof TRAINING_CURRICULUM_STATUSES)[number]
export type TrainingExerciseStatus = 'draft' | 'published'

const CURRICULA_TABLE = 'training_curricula'
const DAYS_TABLE = 'training_curriculum_days'
const EXERCISES_TABLE = 'training_curriculum_exercises'

export interface CurriculumDay {
  id: string
  curriculumId: string
  day: number
  title: string
  summary: string
  skills: string[]
  durationMinutes: number
  position: number
}

export interface CurriculumExercise {
  id: string
  curriculumId: string
  dayId: string
  kind: TrainingExerciseKind
  prompt: string
  expectedPoints: string[]
  rubric: string[]
  position: number
  status: TrainingExerciseStatus
}

export interface TrainingCurriculumContent {
  id: string
  organizationId: string
  key: string
  version: number
  status: TrainingCurriculumStatus
  title: string
  summary: string
  publishedAt: string | null
  publishedBy: string | null
  createdBy: string | null
  createdAt: string
  updatedAt: string
  days: Array<CurriculumDay & { exercises: CurriculumExercise[] }>
}

/** Lightweight version row for lists and chips. */
export interface TrainingCurriculumSummary {
  id: string
  key: string
  version: number
  status: TrainingCurriculumStatus
  title: string
  summary: string
  publishedAt: string | null
  createdAt: string
  updatedAt: string
  dayCount: number
  exerciseCount: number
}

export interface CreateCurriculumInput {
  key?: string
  title?: string
  summary?: string
}

export interface DayPatch {
  title?: string
  summary?: string
  skills?: string[]
  durationMinutes?: number
  day?: number
  position?: number
}

export interface ExercisePatch {
  kind?: TrainingExerciseKind
  prompt?: string
  expectedPoints?: string[]
  rubric?: string[]
  position?: number
  status?: TrainingExerciseStatus
}

export interface AddExerciseInput {
  id?: string
  kind: TrainingExerciseKind
  prompt: string
  expectedPoints?: string[]
  rubric?: string[]
  position?: number
  status?: TrainingExerciseStatus
}

/** Thrown when an id belongs to another tenant or does not exist. */
export class TrainingCurriculumNotFound extends Error {
  constructor() {
    super('TRAINING_CURRICULUM_NOT_FOUND')
    this.name = 'TrainingCurriculumNotFound'
  }
}

export class TrainingCurriculumDayNotFound extends Error {
  constructor() {
    super('TRAINING_CURRICULUM_DAY_NOT_FOUND')
    this.name = 'TrainingCurriculumDayNotFound'
  }
}

export class TrainingCurriculumExerciseNotFound extends Error {
  constructor() {
    super('TRAINING_CURRICULUM_EXERCISE_NOT_FOUND')
    this.name = 'TrainingCurriculumExerciseNotFound'
  }
}

/** Published and archived versions are history: edits happen on a draft. */
export class TrainingCurriculumNotDraft extends Error {
  constructor() {
    super('TRAINING_CURRICULUM_NOT_DRAFT')
    this.name = 'TrainingCurriculumNotDraft'
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function nullableText(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const trimmed = String(value).trim()
  return trimmed.length > 0 ? trimmed : null
}

function integer(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null
}

/** jsonb arrays arrive parsed from Supabase and possibly stringified from SQL. */
function stringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string')
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
    } catch {
      return []
    }
  }
  return []
}

function isExerciseKind(value: unknown): value is TrainingExerciseKind {
  return typeof value === 'string' && (TRAINING_EXERCISE_KINDS as readonly string[]).includes(value)
}

function isExerciseStatus(value: unknown): value is TrainingExerciseStatus {
  return value === 'draft' || value === 'published'
}

function mapDay(row: Record<string, unknown>): CurriculumDay {
  return {
    id: row.id as string,
    curriculumId: row.curriculum_id as string,
    day: (row.day as number) ?? 0,
    title: (row.title as string | null) ?? '',
    summary: (row.summary as string | null) ?? '',
    skills: stringList(row.skills),
    durationMinutes: (row.duration_minutes as number | null) ?? 0,
    position: (row.position as number) ?? 0,
  }
}

function mapExercise(row: Record<string, unknown>): CurriculumExercise {
  return {
    id: row.id as string,
    curriculumId: row.curriculum_id as string,
    dayId: row.day_id as string,
    kind: row.kind as TrainingExerciseKind,
    prompt: (row.prompt as string | null) ?? '',
    expectedPoints: stringList(row.expected_points),
    rubric: stringList(row.rubric),
    position: (row.position as number) ?? 0,
    status: (row.status as TrainingExerciseStatus) ?? 'published',
  }
}

function mapMeta(row: Record<string, unknown>) {
  return {
    id: row.id as string,
    organizationId: row.organization_id as string,
    key: row.key as string,
    version: (row.version as number) ?? 1,
    status: row.status as TrainingCurriculumStatus,
    title: (row.title as string | null) ?? '',
    summary: (row.summary as string | null) ?? '',
    publishedAt: nullableText(row.published_at),
    publishedBy: (row.published_by as string | null) ?? null,
    createdBy: (row.created_by as string | null) ?? null,
    createdAt: (row.created_at as string | null) ?? '',
    updatedAt: (row.updated_at as string | null) ?? '',
  }
}

function assemble(
  meta: ReturnType<typeof mapMeta>,
  days: CurriculumDay[],
  exercises: CurriculumExercise[],
): TrainingCurriculumContent {
  const exercisesByDay = new Map<string, CurriculumExercise[]>()
  for (const exercise of exercises) {
    const list = exercisesByDay.get(exercise.dayId) ?? []
    list.push(exercise)
    exercisesByDay.set(exercise.dayId, list)
  }
  return {
    ...meta,
    days: [...days]
      .sort((a, b) => a.position - b.position || a.day - b.day)
      .map((day) => ({
        ...day,
        exercises: (exercisesByDay.get(day.id) ?? [])
          .slice()
          .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id)),
      })),
  }
}

async function loadDays(
  client: DbClient,
  curriculumIds: readonly string[],
): Promise<Map<string, CurriculumDay[]>> {
  const byCurriculum = new Map<string, CurriculumDay[]>()
  if (curriculumIds.length === 0) return byCurriculum
  const { data, error } = await client
    .from(DAYS_TABLE)
    .select('*')
    .in('curriculum_id', curriculumIds)
    .order('position', { ascending: true })
    .limit(500)
  if (error) throw error
  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    const day = mapDay(row)
    const list = byCurriculum.get(day.curriculumId) ?? []
    list.push(day)
    byCurriculum.set(day.curriculumId, list)
  }
  return byCurriculum
}

async function loadExercises(
  client: DbClient,
  curriculumIds: readonly string[],
): Promise<Map<string, CurriculumExercise[]>> {
  const byCurriculum = new Map<string, CurriculumExercise[]>()
  if (curriculumIds.length === 0) return byCurriculum
  const { data, error } = await client
    .from(EXERCISES_TABLE)
    .select('*')
    .in('curriculum_id', curriculumIds)
    .order('position', { ascending: true })
    .limit(2000)
  if (error) throw error
  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    const exercise = mapExercise(row)
    const list = byCurriculum.get(exercise.curriculumId) ?? []
    list.push(exercise)
    byCurriculum.set(exercise.curriculumId, list)
  }
  return byCurriculum
}

/** All versions of a program, newest first, with their content. */
export async function listCurricula(
  client: DbClient,
  orgId: string,
  key: string = TRAINING_CURRICULUM_KEY,
): Promise<TrainingCurriculumContent[]> {
  const { data, error } = await client
    .from(CURRICULA_TABLE)
    .select('*')
    .eq('organization_id', orgId)
    .eq('key', key)
    .order('version', { ascending: false })
    .limit(200)
  if (error) throw error
  const rows = (data ?? []) as Array<Record<string, unknown>>
  const [days, exercises] = await Promise.all([
    loadDays(client, rows.map((row) => row.id as string)),
    loadExercises(client, rows.map((row) => row.id as string)),
  ])
  return rows.map((row) => {
    const meta = mapMeta(row)
    return assemble(meta, days.get(meta.id) ?? [], exercises.get(meta.id) ?? [])
  })
}

/** Version summaries for chips and lists; derived from the same content reads. */
export async function listVersions(
  client: DbClient,
  orgId: string,
  key: string = TRAINING_CURRICULUM_KEY,
): Promise<TrainingCurriculumSummary[]> {
  const curricula = await listCurricula(client, orgId, key)
  return curricula.map((curriculum) => ({
    id: curriculum.id,
    key: curriculum.key,
    version: curriculum.version,
    status: curriculum.status,
    title: curriculum.title,
    summary: curriculum.summary,
    publishedAt: curriculum.publishedAt,
    createdAt: curriculum.createdAt,
    updatedAt: curriculum.updatedAt,
    dayCount: curriculum.days.length,
    exerciseCount: curriculum.days.reduce((count, day) => count + day.exercises.length, 0),
  }))
}

/** The authoritative version: the highest published one, or null when none. */
export async function getPublishedCurriculum(
  client: DbClient,
  orgId: string,
  key: string = TRAINING_CURRICULUM_KEY,
): Promise<TrainingCurriculumContent | null> {
  const { data, error } = await client
    .from(CURRICULA_TABLE)
    .select('*')
    .eq('organization_id', orgId)
    .eq('key', key)
    .eq('status', 'published')
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  if (!data) return null
  const meta = mapMeta(data as Record<string, unknown>)
  const [days, exercises] = await Promise.all([
    loadDays(client, [meta.id]),
    loadExercises(client, [meta.id]),
  ])
  return assemble(meta, days.get(meta.id) ?? [], exercises.get(meta.id) ?? [])
}

export async function getCurriculum(
  client: DbClient,
  orgId: string,
  curriculumId: string,
): Promise<TrainingCurriculumContent> {
  const { data, error } = await client
    .from(CURRICULA_TABLE)
    .select('*')
    .eq('id', curriculumId)
    .eq('organization_id', orgId)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new TrainingCurriculumNotFound()
  const meta = mapMeta(data as Record<string, unknown>)
  const [days, exercises] = await Promise.all([
    loadDays(client, [meta.id]),
    loadExercises(client, [meta.id]),
  ])
  return assemble(meta, days.get(meta.id) ?? [], exercises.get(meta.id) ?? [])
}

/**
 * Copy the currently published version into a new draft. An edit never changes
 * published history: the draft carries the same stable exercise ids, so every
 * existing progress row still matches the work it was earned on.
 */
export async function createCurriculumVersion(
  client: DbClient,
  orgId: string,
  actorRepId: string,
  input: CreateCurriculumInput = {},
): Promise<TrainingCurriculumContent> {
  const key = text(input.key) || TRAINING_CURRICULUM_KEY
  const versions = await listCurricula(client, orgId, key)
  const latest = versions[0] ?? null
  const source = versions.find((entry) => entry.status === 'published') ?? latest
  const now = new Date().toISOString()

  const { data, error } = await client
    .from(CURRICULA_TABLE)
    .insert({
      organization_id: orgId,
      key,
      version: latest ? latest.version + 1 : 1,
      status: 'draft',
      title: text(input.title) || source?.title || 'BD onboarding',
      summary: text(input.summary) || source?.summary || '',
      created_by: actorRepId,
      created_at: now,
      updated_at: now,
    })
    .select('*')
    .single()
  if (error) throw error
  const meta = mapMeta(data as Record<string, unknown>)
  if (!source) return assemble(meta, [], [])

  const dayPayload = source.days.map((day) => ({
    curriculum_id: meta.id,
    day: day.day,
    title: day.title,
    summary: day.summary,
    skills: JSON.stringify(day.skills),
    duration_minutes: day.durationMinutes,
    position: day.position,
  }))
  const { error: dayError } = await client.from(DAYS_TABLE).insert(dayPayload)
  if (dayError) throw dayError

  // New day ids exist only after insert; map the old day number to the new row.
  const { data: insertedDays, error: daysError } = await client
    .from(DAYS_TABLE)
    .select('*')
    .eq('curriculum_id', meta.id)
    .order('position', { ascending: true })
    .limit(500)
  if (daysError) throw daysError
  const dayIdByNumber = new Map<number, string>()
  for (const row of (insertedDays ?? []) as Array<Record<string, unknown>>) {
    dayIdByNumber.set((row.day as number) ?? 0, row.id as string)
  }

  const exercisePayload = source.days.flatMap((day) => {
    const dayId = dayIdByNumber.get(day.day)
    if (!dayId) return []
    return day.exercises.map((exercise) => ({
      id: exercise.id,
      curriculum_id: meta.id,
      day_id: dayId,
      kind: exercise.kind,
      prompt: exercise.prompt,
      expected_points: JSON.stringify(exercise.expectedPoints),
      rubric: JSON.stringify(exercise.rubric),
      position: exercise.position,
      status: exercise.status,
    }))
  })
  if (exercisePayload.length > 0) {
    const { error: exerciseError } = await client.from(EXERCISES_TABLE).insert(exercisePayload)
    if (exerciseError) throw exerciseError
  }

  return getCurriculum(client, orgId, meta.id)
}

/** Publish a draft; the previous published version becomes archived. */
export async function publishCurriculum(
  client: DbClient,
  orgId: string,
  curriculumId: string,
  actorRepId: string,
): Promise<TrainingCurriculumContent> {
  const current = await getCurriculum(client, orgId, curriculumId)
  const now = new Date().toISOString()

  const { data, error } = await client
    .from(CURRICULA_TABLE)
    .update({
      status: 'published',
      published_at: now,
      published_by: actorRepId,
      updated_at: now,
    })
    .eq('id', curriculumId)
    .eq('organization_id', orgId)
    .select('*')
    .single()
  if (error) throw error

  await client
    .from(CURRICULA_TABLE)
    .update({ status: 'archived', updated_at: now })
    .eq('organization_id', orgId)
    .eq('key', current.key)
    .eq('status', 'published')
    .neq('id', curriculumId)

  return {
    ...current,
    ...mapMeta(data as Record<string, unknown>),
  }
}

async function requireCurriculumDraft(
  client: DbClient,
  orgId: string,
  curriculumId: string,
): Promise<void> {
  const { data, error } = await client
    .from(CURRICULA_TABLE)
    .select('id, status')
    .eq('id', curriculumId)
    .eq('organization_id', orgId)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new TrainingCurriculumNotFound()
  await requireDraft(data.status as TrainingCurriculumStatus)
}

async function requireDraft(status: TrainingCurriculumStatus): Promise<void> {
  if (status !== 'draft') throw new TrainingCurriculumNotDraft()
}

function validateDayPatch(patch: DayPatch): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  if (patch.title !== undefined) {
    const title = text(patch.title)
    if (!title) throw new Error('INVALID_TITLE')
    payload.title = title
  }
  if (patch.summary !== undefined) payload.summary = text(patch.summary)
  if (patch.skills !== undefined) {
    if (
      !Array.isArray(patch.skills) ||
      patch.skills.some((skill) => typeof skill !== 'string' || !skill.trim())
    ) {
      throw new Error('INVALID_SKILLS')
    }
    payload.skills = JSON.stringify(patch.skills.map((skill) => skill.trim()))
  }
  if (patch.durationMinutes !== undefined) {
    const duration = integer(patch.durationMinutes)
    if (duration === null || duration < 0) throw new Error('INVALID_DURATION')
    payload.duration_minutes = duration
  }
  if (patch.day !== undefined) {
    const day = integer(patch.day)
    if (day === null || day < 1) throw new Error('INVALID_DAY')
    payload.day = day
  }
  if (patch.position !== undefined) {
    const position = integer(patch.position)
    if (position === null || position < 0) throw new Error('INVALID_POSITION')
    payload.position = position
  }
  return payload
}

export async function updateDay(
  client: DbClient,
  orgId: string,
  dayId: string,
  patch: DayPatch,
): Promise<CurriculumDay> {
  const payload = validateDayPatch(patch)
  const { data: dayRow, error } = await client
    .from(DAYS_TABLE)
    .select('*')
    .eq('id', dayId)
    .maybeSingle()
  if (error) throw error
  if (!dayRow) throw new TrainingCurriculumDayNotFound()

  const { data: curriculumRow, error: curriculumError } = await client
    .from(CURRICULA_TABLE)
    .select('id, organization_id, status')
    .eq('id', (dayRow as Record<string, unknown>).curriculum_id as string)
    .eq('organization_id', orgId)
    .maybeSingle()
  if (curriculumError) throw curriculumError
  if (!curriculumRow) throw new TrainingCurriculumDayNotFound()
  await requireDraft(curriculumRow.status as TrainingCurriculumStatus)

  const { data, error: updateError } = await client
    .from(DAYS_TABLE)
    .update(payload)
    .eq('id', dayId)
    .select('*')
    .single()
  if (updateError) throw updateError
  return mapDay(data as Record<string, unknown>)
}

function validateExercisePatch(patch: ExercisePatch): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  if (patch.kind !== undefined) {
    if (!isExerciseKind(patch.kind)) throw new Error('INVALID_KIND')
    payload.kind = patch.kind
  }
  if (patch.prompt !== undefined) {
    const prompt = text(patch.prompt)
    if (!prompt) throw new Error('INVALID_PROMPT')
    payload.prompt = prompt
  }
  if (patch.expectedPoints !== undefined) {
    if (!Array.isArray(patch.expectedPoints)) throw new Error('INVALID_EXPECTED_POINTS')
    payload.expected_points = JSON.stringify(patch.expectedPoints.map((point) => String(point).trim()).filter(Boolean))
  }
  if (patch.rubric !== undefined) {
    if (!Array.isArray(patch.rubric)) throw new Error('INVALID_RUBRIC')
    payload.rubric = JSON.stringify(patch.rubric.map((criterion) => String(criterion).trim()).filter(Boolean))
  }
  if (patch.position !== undefined) {
    const position = integer(patch.position)
    if (position === null || position < 0) throw new Error('INVALID_POSITION')
    payload.position = position
  }
  if (patch.status !== undefined) {
    if (!isExerciseStatus(patch.status)) throw new Error('INVALID_STATUS')
    payload.status = patch.status
  }
  return payload
}

export async function updateExercise(
  client: DbClient,
  orgId: string,
  curriculumId: string,
  exerciseId: string,
  patch: ExercisePatch,
): Promise<CurriculumExercise> {
  const payload = validateExercisePatch(patch)
  await requireCurriculumDraft(client, orgId, curriculumId)

  const { data: existing, error: findError } = await client
    .from(EXERCISES_TABLE)
    .select('id')
    .eq('id', exerciseId)
    .eq('curriculum_id', curriculumId)
    .maybeSingle()
  if (findError) throw findError
  if (!existing) throw new TrainingCurriculumExerciseNotFound()

  const { data, error } = await client
    .from(EXERCISES_TABLE)
    .update(payload)
    .eq('id', exerciseId)
    .eq('curriculum_id', curriculumId)
    .select('*')
    .single()
  if (error) throw error
  if (!data) throw new TrainingCurriculumExerciseNotFound()
  return mapExercise(data as Record<string, unknown>)
}

export async function addExercise(
  client: DbClient,
  orgId: string,
  dayId: string,
  input: AddExerciseInput,
): Promise<CurriculumExercise> {
  if (!isExerciseKind(input.kind)) throw new Error('INVALID_KIND')
  const prompt = text(input.prompt)
  if (!prompt) throw new Error('INVALID_PROMPT')
  const expectedPoints = (input.expectedPoints ?? []).map((point) => String(point).trim()).filter(Boolean)
  const rubric = (input.rubric ?? []).map((criterion) => String(criterion).trim()).filter(Boolean)
  const status = input.status ?? 'published'
  if (!isExerciseStatus(status)) throw new Error('INVALID_STATUS')

  const { data: dayRow, error } = await client
    .from(DAYS_TABLE)
    .select('*')
    .eq('id', dayId)
    .maybeSingle()
  if (error) throw error
  if (!dayRow) throw new TrainingCurriculumDayNotFound()

  const { data: curriculumRow, error: curriculumError } = await client
    .from(CURRICULA_TABLE)
    .select('id, organization_id, status')
    .eq('id', (dayRow as Record<string, unknown>).curriculum_id as string)
    .eq('organization_id', orgId)
    .maybeSingle()
  if (curriculumError) throw curriculumError
  if (!curriculumRow) throw new TrainingCurriculumDayNotFound()
  await requireDraft(curriculumRow.status as TrainingCurriculumStatus)

  const day = mapDay(dayRow as Record<string, unknown>)
  let exerciseId = text(input.id)
  if (exerciseId) {
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(exerciseId)) throw new Error('INVALID_EXERCISE_ID')
  } else {
    const { data: siblings, error: siblingError } = await client
      .from(EXERCISES_TABLE)
      .select('id')
      .eq('day_id', dayId)
      .limit(200)
    if (siblingError) throw siblingError
    let next = 1
    for (const row of (siblings ?? []) as Array<{ id: string }>) {
      const match = /^d\d+-e(\d+)$/.exec(row.id)
      if (match) next = Math.max(next, Number(match[1]) + 1)
    }
    exerciseId = `d${day.day}-e${next}`
  }

  const { data, error: insertError } = await client
    .from(EXERCISES_TABLE)
    .insert({
      id: exerciseId,
      curriculum_id: day.curriculumId,
      day_id: dayId,
      kind: input.kind,
      prompt,
      expected_points: JSON.stringify(expectedPoints),
      rubric: JSON.stringify(rubric),
      position: input.position ?? 0,
      status,
    })
    .select('*')
    .single()
  if (insertError) throw insertError
  return mapExercise(data as Record<string, unknown>)
}

export async function removeExercise(
  client: DbClient,
  orgId: string,
  curriculumId: string,
  exerciseId: string,
): Promise<void> {
  await requireCurriculumDraft(client, orgId, curriculumId)
  const { data: existing, error: findError } = await client
    .from(EXERCISES_TABLE)
    .select('id')
    .eq('id', exerciseId)
    .eq('curriculum_id', curriculumId)
    .maybeSingle()
  if (findError) throw findError
  if (!existing) throw new TrainingCurriculumExerciseNotFound()

  const { error } = await client
    .from(EXERCISES_TABLE)
    .delete()
    .eq('id', exerciseId)
    .eq('curriculum_id', curriculumId)
  if (error) throw error
}

/** The curriculum as the trainee workspace expects it (stable day slugs). */
export function toTrainingDays(content: TrainingCurriculumContent): TrainingDay[] {
  return content.days.map((day) => ({
    id: `day-${day.day}`,
    day: day.day,
    title: day.title,
    summary: day.summary,
    skills: day.skills,
    durationMinutes: day.durationMinutes,
    exercises: day.exercises.map((exercise) => ({
      id: exercise.id,
      kind: exercise.kind,
      prompt: exercise.prompt,
      expectedPoints: exercise.expectedPoints,
    })),
  }))
}

export function trainingCurriculumStamp(key: string, version: number): string {
  return `${key}-v${version}`
}

export interface PublishedTrainingScope {
  version: string
  exerciseIds: Set<string>
}

/**
 * The published curriculum as a progress-write scope: the version stamp to
 * store and the set of exercise ids a trainee may submit.
 */
export async function getPublishedTrainingScope(
  client: DbClient,
  orgId: string,
): Promise<PublishedTrainingScope | null> {
  const published = await getPublishedCurriculum(client, orgId)
  if (!published) return null
  const days = toTrainingDays(published)
  return {
    version: trainingCurriculumStamp(published.key, published.version),
    exerciseIds: new Set(days.flatMap((day) => day.exercises.map((exercise) => exercise.id))),
  }
}
