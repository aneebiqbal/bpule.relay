/**
 * Automatic coaching triggers — manager review → coaching, outcome → coaching.
 *
 * A review that flags `needs_coaching` (or leaves a weak training day) opens
 * ONE idempotent coaching task through the canonical execution writer
 * (`executeCoachingTask`), so the review write and the coaching task share one
 * dedupe rule. A repeated lost-no-reply pattern opens a separate outcome task
 * with its own stable title; replaying the outcome never stacks duplicates.
 *
 * No external message is sent from here. The task is internal work.
 */
import type { DbClient } from '@/lib/db/types'
import type { AuthContext } from '@/lib/auth/organization'
import type { ScoutStore } from '@/lib/store/types'
import { createAssignedTask } from '@/lib/tasks/assigned-tasks'
import { executeCoachingTask, type CoachingResult } from '@/lib/execution/service'
import { trainingDay } from '@/lib/training/curriculum'
import {
  listTrainingProgress,
  projectRepReadiness,
  type RepReadiness,
  type TrainingProgressRow,
  type TrainingStatus,
} from '@/lib/training/service'

/** Repeated lost-with-no-reply outcomes before a coaching task opens. */
export const OUTCOME_COACHING_THRESHOLD = 3
/** Rolling window for the outcome pattern. */
export const OUTCOME_COACHING_WINDOW_DAYS = 30
/** Stable title, so the outcome trigger is idempotent per rep. */
export const OUTCOME_COACHING_TITLE = 'BD coaching — repeated lost-no-reply outcomes'

const DAY_MS = 86_400_000

export interface PersonalizedTask {
  day: number
  title: string
  skills: string[]
  reason: string
  exercises: Array<{ id: string; kind: string; prompt: string }>
}

export interface OutcomeCoachingResult {
  repId: string
  taskId: string | null
  created: boolean
  lostNoReply: number
  reason: string | null
}

/**
 * Deterministic improvement tasks from weak skills: one task per weak day, in
 * day order, naming the day's skills and the exercises that are not passed.
 * Pure projection — it never writes.
 */
export function personalizedTasks(
  rows: ReadonlyArray<TrainingProgressRow>,
  readiness: Pick<RepReadiness, 'weakDays'>,
): PersonalizedTask[] {
  const byExercise = new Map(rows.map((row) => [row.exerciseId, row]))
  const days = [...new Set(readiness.weakDays)]
    .filter((day) => Number.isInteger(day))
    .sort((a, b) => a - b)

  const tasks: PersonalizedTask[] = []
  for (const day of days) {
    const curriculum = trainingDay(day)
    if (!curriculum) continue
    const exercises = curriculum.exercises
      .filter((exercise) => byExercise.get(exercise.id)?.status !== 'passed')
      .map((exercise) => ({ id: exercise.id, kind: exercise.kind, prompt: exercise.prompt }))
    tasks.push({
      day,
      title: `Practice day ${day}: ${curriculum.title}`,
      skills: [...curriculum.skills],
      reason: `Day ${day} is not clear — ${exercises.length} exercise(s) still need work.`,
      exercises,
    })
  }
  return tasks
}

/**
 * The auto-coaching auth. The route has already gated the actor as
 * manager/admin/owner; the synthetic admin scope lets the canonical task writer
 * assign inside the organization without a second scope lookup.
 */
function coachingAuth(orgId: string, actorRepId: string): AuthContext {
  return {
    repId: actorRepId,
    orgId,
    orgName: '',
    organizationRole: 'ADMIN',
    teamMemberships: [],
    managedTeamIds: [],
    memberTeamIds: [],
    capabilities: new Set<string>(),
    isOwner: false,
    isAdmin: true,
    isManager: true,
    isMember: true,
  }
}

/** The execution service only needs the client; the store is a thin adapter. */
function clientStore(client: DbClient): ScoutStore {
  return { getSupabaseClient: () => client } as ScoutStore
}

/**
 * Open the rep's one coaching task after a manager review. The review write has
 * already happened; this is best-effort and idempotent. Returns null when the
 * rep has no weak day, so a healthy review opens nothing.
 */
export async function maybeOpenCoachingFromReview(
  client: DbClient,
  orgId: string,
  repId: string,
  exerciseId: string,
  status: TrainingStatus | null | undefined,
  actorRepId?: string | null,
): Promise<CoachingResult | null> {
  const rows = await listTrainingProgress(client, orgId, repId)
  const readiness = projectRepReadiness(rows)
  const reviewed = rows.find((row) => row.exerciseId === exerciseId)
  const flagged = status === 'needs_coaching' || reviewed?.status === 'needs_coaching'
  if (!flagged && readiness.weakDays.length === 0) return null

  return executeCoachingTask(clientStore(client), coachingAuth(orgId, actorRepId ?? repId), { repId })
}

/**
 * Open one outcome-coaching task when the rep has at least
 * `OUTCOME_COACHING_THRESHOLD` lost-no-reply outcomes inside the window.
 * Idempotent per rep: the stable title is the dedupe key.
 *
 * Integrator (outcome route is owned elsewhere): after `recordLeadOutcomeLearning`
 * in `POST /api/leads/[id]/outcome`, call
 *   maybeOpenCoachingFromOutcome(client, detail.organizationId, ownerRepId, auth.repId)
 * so the rep gets one coaching task once the pattern is real. Never let it fail
 * the outcome write.
 */
export async function maybeOpenCoachingFromOutcome(
  client: DbClient,
  orgId: string,
  repId: string,
  actorRepId?: string | null,
  now: Date = new Date(),
): Promise<OutcomeCoachingResult> {
  const lostNoReply = await countLostNoReplyOutcomes(client, orgId, repId, now)
  if (lostNoReply < OUTCOME_COACHING_THRESHOLD) {
    return {
      repId,
      taskId: null,
      created: false,
      lostNoReply,
      reason: `Only ${lostNoReply} lost-no-reply outcome(s) in ${OUTCOME_COACHING_WINDOW_DAYS} days.`,
    }
  }

  const existing = await client
    .from('assigned_tasks')
    .select('id')
    .eq('organization_id', orgId)
    .eq('assignee_rep_id', repId)
    .eq('kind', 'REVIEW')
    .eq('title', OUTCOME_COACHING_TITLE)
    .in('status', ['OPEN', 'IN_PROGRESS', 'WAITING'])
    .maybeSingle()
  if (existing.error) throw existing.error
  if (existing.data) {
    return {
      repId,
      taskId: existing.data.id as string,
      created: false,
      lostNoReply,
      reason: 'Outcome coaching task already exists.',
    }
  }

  const task = await createAssignedTask(client, coachingAuth(orgId, actorRepId ?? repId), {
    assigneeRepId: repId,
    kind: 'REVIEW',
    title: OUTCOME_COACHING_TITLE,
    description: `Coach the rep on follow-up quality: ${lostNoReply} lost opportunities had outreach with no reply in the last ${OUTCOME_COACHING_WINDOW_DAYS} days.`,
  })
  return { repId, taskId: task.id, created: true, lostNoReply, reason: null }
}

/**
 * Lost leads owned by the rep whose conversation shows outreach with no reply
 * and a `lost_at` inside the window. Mirrors the outcome-learning signal; the
 * outcome route owns the preference proposal, this owns the coaching task.
 */
export async function countLostNoReplyOutcomes(
  client: DbClient,
  orgId: string,
  repId: string,
  now: Date = new Date(),
): Promise<number> {
  const cutoffMs = now.getTime() - OUTCOME_COACHING_WINDOW_DAYS * DAY_MS
  const [lostLeadRes, lostConversationRes] = await Promise.all([
    client
      .from('leads')
      .select('id')
      .eq('organization_id', orgId)
      .eq('owner_rep_id', repId)
      .eq('status', 'lost')
      .limit(500),
    client
      .from('conversation_states')
      .select('lead_id, last_sent_at, last_reply_at, lost_at')
      .eq('organization_id', orgId)
      .not('lost_at', 'is', null)
      .limit(1000),
  ])
  if (lostLeadRes.error) throw lostLeadRes.error
  if (lostConversationRes.error) throw lostConversationRes.error

  const repLeadIds = new Set(
    ((lostLeadRes.data ?? []) as Array<{ id: string }>).map((row) => String(row.id)),
  )
  let count = 0
  for (const row of ((lostConversationRes.data ?? []) as Array<Record<string, unknown>>)) {
    const leadId = String(row.lead_id)
    if (!repLeadIds.has(leadId)) continue
    const lostMs = parseTime(row.lost_at)
    if (lostMs === null || lostMs < cutoffMs) continue
    if (!row.last_sent_at || row.last_reply_at) continue
    count += 1
  }
  return count
}

function parseTime(value: unknown): number | null {
  if (typeof value !== 'string' || !value) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}
