/**
 * Pure projection of canonical facts into an ordered DailyAction list.
 *
 * Reads only: RepWorkspaceData (Inbox day, unified tasks, target summary,
 * profiles today, Upwork jobs) and RepCoverageView (coverage/readiness).
 * Writes nothing, counts nothing independently, and never asks a model for
 * priority — urgency comes from the explicit URGENCY_RANK contract.
 */
import type { RepWorkspaceData } from '@/lib/rep-home/rep-workspace-data'
import type { RepCoverageView } from '@/lib/coverage/load'
import type { UnifiedTask } from '@/lib/tasks/types'
import { channelLabel } from '@/lib/profiles/channel'
import { followUpDueAt, isArchiveCandidate } from '@/lib/upwork/lifecycle'
import { commercialStageForTask, presentationForStage } from '@/lib/tasks/task-priority-policy'
import type { CommercialStage } from '@/lib/tasks/types'
import { compareDailyActions, URGENCY_RANK, type DailyAction, type DailyActionType } from './types'
import { v9DailyActions } from './v9-queue'

function actionChannel(channel: string | null | undefined): string {
  return channel ? channelLabel(channel) : 'Any channel'
}

function profileLabel(profileName: string | null | undefined, companyName: string | null | undefined): string {
  return profileName || companyName || 'Your work'
}

/** Age text from a timestamp; never a relative-to-now guess on the server. */
function ageText(from: string | null | undefined, now: number): string {
  if (!from) return 'No date set'
  const then = Date.parse(from)
  if (!Number.isFinite(then)) return 'No date set'
  const minutes = Math.max(0, Math.round((now - then) / 60_000))
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  return `${days}d ago`
}

function remainingText(remaining: number): string {
  return `${remaining} remaining`
}

/**
 * Today's commercial priority inside one urgency class (lower = do it first).
 *
 * The contract, highest value first:
 *   direct meeting coordination → outstanding commitments → genuine commercial
 *   interest → unanswered actionable questions → active qualified opportunities
 *   → relevant Upwork opportunities → appropriate follow-ups → research /
 *   prospecting → coaching.
 *
 * Urgency (P0 blocker, P1 live conversation, P2 overdue commitment) still
 * outranks this: a client waiting on a reply is never buried under a meeting.
 * Raw outreach volume is never a stage.
 */
function stageForTask(task: UnifiedTask): CommercialStage {
  return task.stage ?? commercialStageForTask(task)
}

/** The five things every Today row must show, from the task when it has them. */
function contentForTask(task: UnifiedTask, stage: CommercialStage): Pick<
  DailyAction,
  'nextAction' | 'evidence' | 'preparation' | 'nextMilestone' | 'preparationMinutes'
> {
  const stagePresentation = presentationForStage(stage)
  return {
    nextAction: task.nextAction?.trim() || stagePresentation.nextAction,
    evidence: task.evidence?.trim() || task.note?.trim() || task.reason,
    preparation: task.preparation?.trim() || stagePresentation.preparation,
    nextMilestone: task.nextMilestone?.trim() || stagePresentation.nextMilestone,
    preparationMinutes: task.preparationMinutes ?? null,
  }
}

export interface ProjectDailyActionsInput {
  data: RepWorkspaceData
  coverage?: RepCoverageView | null
  now?: number
  limit?: number
}

export function projectDailyActions(input: ProjectDailyActionsInput): DailyAction[] {
  const now = input.now ?? Date.now()
  const actions: DailyAction[] = []

  // Identity → channel, from the canonical coverage view. The unified task's
  // `profileId` is the revenue identity id (its `profileName` is the identity
  // name), so this is the key that actually matches.
  const channelByIdentity = new Map<string, string>()
  const coverageView = input.coverage ?? input.data.coverage
  if (coverageView) {
    for (const profile of [...coverageView.own, ...coverageView.covering]) {
      for (const identityId of profile.identityIds) {
        if (profile.channels[0]) channelByIdentity.set(identityId, profile.channels[0])
      }
    }
  }
  const channelFor = (task: { profileId?: string | null; channel?: string | null }): string => {
    if (task.channel) return actionChannel(task.channel)
    return actionChannel(task.profileId ? channelByIdentity.get(task.profileId) : undefined)
  }

  const tasks = input.data.unifiedTasks ?? []

  // ── Inbox + follow-ups + assigned work, from the canonical unified task list ──
  for (const task of tasks) {
    // A WAITING task is blocked on someone else; the rep cannot act on it yet,
    // so recommending it as a next action is a misleading queue.
    if (task.status === 'DONE' || task.status === 'CANCELLED' || task.status === 'WAITING') continue

    const channel = channelFor(task)
    const profile = task.profileName
      ? `${task.profileName} · ${channel}`
      : profileLabel(null, task.companyName)
    const id = `task:${task.id}`
    const due = task.dueAt ?? task.createdAt ?? null
    const stage = stageForTask(task)
    const content = contentForTask(task, stage)

    if (task.source === 'ASSIGNED') {
      const overdue = due ? Date.parse(due) < now : false
      actions.push({
        id,
        type: 'TASK',
        urgency: overdue ? 'P2' : 'P3',
        urgencyRank: URGENCY_RANK[overdue ? 'P2' : 'P3'],
        stage,
        source: 'Tasks',
        profile,
        channel,
        subject: task.title,
        // The description is the why; "Assigned by X" alone explains nothing.
        reason: task.note?.trim() || task.reason || 'Assigned to you',
        age: ageText(due, now),
        dueAt: due,
        destination: `/tasks?task=${task.id}`,
        blocking: overdue,
        owner: 'You',
        ...content,
        leadId: task.leadId ?? null,
      })
      continue
    }

    if (task.kind === 'FOLLOW_UP') {
      actions.push({
        id,
        type: 'FOLLOW_UP',
        urgency: 'P3',
        urgencyRank: URGENCY_RANK.P3,
        stage,
        source: 'Follow-ups',
        profile,
        channel,
        subject: task.title,
        reason: task.reason || 'Follow-up due',
        age: ageText(due, now),
        dueAt: due,
        destination: task.action?.href ?? '/tasks',
        blocking: false,
        owner: 'You',
        ...content,
        leadId: task.leadId ?? null,
      })
      continue
    }

    if (task.kind === 'REPLY' || task.kind === 'SEND_MESSAGE') {
      actions.push({
        id,
        type: 'INBOX_REPLY',
        urgency: 'P1',
        urgencyRank: URGENCY_RANK.P1,
        stage,
        source: 'Inbox',
        profile,
        channel,
        subject: task.title,
        reason: task.reason || 'Client is waiting for your reply',
        age: ageText(due, now),
        dueAt: due,
        destination: task.action?.href ?? '/chats',
        blocking: false,
        owner: 'You',
        ...content,
        leadId: task.leadId ?? null,
      })
      continue
    }

    // Every other open unified task (CONNECT, PROPOSAL, RESEARCH, REVIEW,
    // ADMIN, MEETING, CUSTOM) is still real work. Dropping it made the queue
    // read "caught up" while actionable work was pending.
    actions.push({
      id,
      type: 'TASK',
      urgency: 'P3',
      urgencyRank: URGENCY_RANK.P3,
      stage,
      source: 'Tasks',
      profile,
      channel,
      subject: task.title,
      reason: task.reason || 'Open task',
      age: ageText(due, now),
      dueAt: due,
      destination: `/tasks?task=${task.id}`,
      blocking: false,
      owner: 'You',
      ...content,
      leadId: task.leadId ?? null,
    })
  }

  // ── Target shortfall, per profile ──────────────────────────────────────────
  for (const profile of input.data.profilesToday ?? []) {
    if (profile.remaining <= 0) continue
    const channelName = profile.channelNames?.[0] ?? actionChannel(profile.channels?.[0])
    const label = profile.name ? `${profile.name} · ${channelName}` : 'Profile'
    actions.push({
      id: `target:${profile.profileId}`,
      type: 'TARGET',
      urgency: 'P5',
      urgencyRank: URGENCY_RANK.P5,
      source: 'Targets',
      profile: label,
      channel: channelName,
      subject: `${profile.remaining} of ${profile.targetCount} actions remaining`,
      reason: profile.targets
        .filter((t) => t.remaining > 0)
        .map((t) => `${t.remaining} ${t.label}`)
        .join(' · ') || 'Daily target shortfall',
      age: remainingText(profile.remaining),
      dueAt: null,
      destination: '/dashboard',
      blocking: false,
      owner: 'You',
      // A shortfall is a volume signal, never a commercial stage: it sorts last
      // inside its urgency class so it cannot outrank a meeting or a commitment.
      stage: 9,
      nextAction: 'Continue the profile work',
      evidence: 'Daily target progress from the canonical accountability rows',
      preparation: 'Review the profile’s recent activity and today’s remaining actions.',
      nextMilestone: 'Daily target met',
      preparationMinutes: null,
    })
  }

  // ── Coverage exceptions and readiness blockers ─────────────────────────────
  const coverage = input.coverage ?? input.data.coverage
  if (coverage) {
    for (const profile of [...coverage.own, ...coverage.covering]) {
      const label = profile.name
        ? `${profile.name} · ${actionChannel(profile.channels[0])}`
        : 'Profile'
      if (profile.status === 'UNCOVERED' || !profile.primaryIsAvailable) {
        actions.push({
          id: `coverage:${profile.profileId}`,
          type: 'COVERAGE',
          urgency: 'P0',
          urgencyRank: URGENCY_RANK.P0,
          source: 'Coverage',
          profile: label,
          channel: actionChannel(profile.channels[0]),
          subject: profile.primaryIsAvailable
            ? 'Profile has no operator'
            : `${profile.primaryRepName ?? 'Primary'} is unavailable`,
          reason:
            profile.activeCoveringRepName
              ? `Covered by ${profile.activeCoveringRepName}`
              : profile.recommendationReasons[0] ?? 'No confirmed operator',
          age: profile.activeCoverageUntil ? `until ${profile.activeCoverageUntil}` : 'Open',
          dueAt: null,
          // The coverage panel lives on the dashboard; there is no /team/coverage.
          destination: '/dashboard',
          blocking: true,
          // The current operator is the covering rep when cover is active —
          // never the primary who is away.
          owner: profile.activeCoveringRepName ?? profile.primaryRepName ?? 'Unassigned',
          // Operational blocker: urgency carries it, the commercial stage is last.
          stage: 9,
          nextAction: 'Confirm an operator for this profile',
          evidence: profile.recommendationReasons[0] ?? 'No confirmed operator',
          preparation: 'Check who is available and the coverage window.',
          nextMilestone: 'Profile covered',
          preparationMinutes: null,
        })
      }
    }

    for (const row of coverage.readiness ?? []) {
      if (row.ready) continue
      const name = (coverage.own.find((p) => p.profileId === row.profileId)?.name)
        ?? (coverage.covering.find((p) => p.profileId === row.profileId)?.name)
        ?? 'Profile'
      actions.push({
        id: `readiness:${row.profileId}`,
        type: 'READINESS',
        urgency: 'P4',
        urgencyRank: URGENCY_RANK.P4,
        source: 'Readiness',
        profile: name,
        channel: actionChannel(
          (coverage.own.find((p) => p.profileId === row.profileId)?.channels[0])
            ?? (coverage.covering.find((p) => p.profileId === row.profileId)?.channels[0]),
        ),
        subject: `${name} needs access confirmation`,
        reason: 'Profile access is not confirmed, so work cannot start',
        age: 'Open',
        dueAt: null,
        destination: '/dashboard',
        blocking: false,
        owner: 'You',
        stage: 9,
        nextAction: 'Confirm profile access',
        evidence: 'Profile access is not confirmed',
        preparation: 'Verify the channel login and permissions.',
        nextMilestone: 'Access confirmed',
        preparationMinutes: null,
      })
    }
  }

  // ── Upwork: apply, follow up, reply, interview, archive review ─────────────
  for (const job of input.data.upworkJobs ?? []) {
    const action = upworkDailyAction(job, now)
    if (!action) continue
    // A client reply is genuine interest (or an actionable question); a
    // follow-up is stage 7; saved jobs, drafts and interviews are stage 6.
    const question = /\b(question|asked|how much|how many|how long|what|when|can you|could you|do you)\b/i.test(action.reason)
    const stage = action.type === 'INBOX_REPLY'
      ? (question ? 4 : 3)
      : action.type === 'FOLLOW_UP'
        ? 7
        : 6
    const stagePresentation = presentationForStage(stage)
    actions.push({
      id: `upwork:${job.id}`,
      type: action.type,
      urgency: action.urgency,
      urgencyRank: URGENCY_RANK[action.urgency],
      stage,
      source: 'Upwork',
      profile: job.company || 'Upwork job',
      channel: 'Upwork',
      subject: job.title,
      reason: action.reason,
      age: 'Saved',
      dueAt: null,
      destination: `/upwork/${job.id}`,
      blocking: false,
      owner: 'You',
      nextAction: stagePresentation.nextAction,
      evidence: job.fitScore != null ? `Fit evidence: ${job.fitScore}/100` : 'Saved Upwork job',
      preparation: stagePresentation.preparation,
      nextMilestone: stagePresentation.nextMilestone,
      preparationMinutes: null,
    })
  }

  // ── V9: qualified opportunities + onboarding, same ordered queue ───────────
  if (input.data.v9) actions.push(...v9DailyActions(input.data.v9))

  return actions.sort(compareDailyActions).slice(0, input.limit ?? 5)
}

interface UpworkDailyAction {
  type: DailyActionType
  urgency: 'P1' | 'P2' | 'P3' | 'P4'
  reason: string
}

/**
 * The one Upwork next action for a job, derived from canonical facts. Follow-up
 * due and archive review are computed from the application and follow-up
 * timestamps — never from a generated proposal or a stored status flag.
 */
export function upworkDailyAction(
  job: { status?: string; submittedAt?: string | null; firstReplyAt?: string | null; followUps?: string[] },
  now: number,
): UpworkDailyAction | null {
  const nowIso = new Date(now).toISOString()
  switch (job.status) {
    case 'SAVED':
      return { type: 'UPWORK', urgency: 'P4', reason: 'Saved job to review' }
    case 'DRAFT_READY':
      return { type: 'UPWORK', urgency: 'P3', reason: 'Draft ready to apply' }
    case 'CLIENT_REPLIED':
      return { type: 'INBOX_REPLY', urgency: 'P1', reason: 'Client replied' }
    case 'INTERVIEW':
      return { type: 'UPWORK', urgency: 'P1', reason: 'Interview scheduled' }
    case 'APPLIED': {
      if (job.firstReplyAt) return null
      const followUps = job.followUps ?? []
      const due = followUpDueAt(job.submittedAt ?? null, followUps, job.firstReplyAt ?? null)
      if (due && due <= nowIso) return { type: 'FOLLOW_UP', urgency: 'P2', reason: 'Follow-up due' }
      if (isArchiveCandidate(job.submittedAt ?? null, followUps, job.firstReplyAt ?? null, nowIso)) {
        return { type: 'UPWORK', urgency: 'P4', reason: 'Ready to archive' }
      }
      return null
    }
    default:
      return null
  }
}
