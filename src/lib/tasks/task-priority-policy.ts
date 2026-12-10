import type { RelayTodayAction } from '@/lib/tasks/relay-today-action'
import { TODAY_FOLLOWUP_KINDS, TODAY_REPLY_KINDS } from '@/lib/relay/today-counts'
import type {
  CommercialIntent,
  CommercialStage,
  UnifiedTaskKind,
  UnifiedTaskPriority,
} from '@/lib/tasks/types'
import { overdueSeverity } from '@/lib/rep-home/action-presentation'

const REPLY_SET = new Set<string>(TODAY_REPLY_KINDS)
const FOLLOWUP_SET = new Set<string>(TODAY_FOLLOWUP_KINDS)

/** Single mapping for derived-task priority — no page-specific overrides. */
export function derivedTaskPriority(action: RelayTodayAction, now = Date.now()): UnifiedTaskPriority {
  if (action.kind === 'admin_review') return 'CRITICAL'
  if (action.kind === 'meeting_coordination') return 'CRITICAL'
  if (action.kind === 'opportunity_assessment') return 'HIGH'

  if (REPLY_SET.has(action.kind)) {
    const raw = `${action.whatHappened} ${action.whyItMatters}`.toLowerCase()
    if (raw.includes('thread') && (raw.includes('mismatch') || raw.includes('review'))) return 'CRITICAL'
    if (raw.includes('positive') || action.priority === 'urgent') return 'HIGH'
    return 'HIGH'
  }

  if (FOLLOWUP_SET.has(action.kind)) {
    const sev = overdueSeverity(action.createdAt, now)
    if (sev === 'critical') return 'HIGH'
    return 'NORMAL'
  }

  if (action.kind === 'proposal_ready' || action.humanAction === 'APPLY_UPWORK') return 'HIGH'
  if (action.kind === 'high_fit_lead' || action.kind === 'new_opportunity') {
    if (action.humanAction === 'RESEARCH') return 'NORMAL'
    return action.priority === 'urgent' || action.priority === 'high' ? 'HIGH' : 'NORMAL'
  }
  if (action.kind === 'connection_dm_due') return 'NORMAL'
  if (action.humanAction === 'RESEARCH') return 'NORMAL'
  if (action.priority === 'urgent') return 'CRITICAL'
  if (action.priority === 'high') return 'HIGH'
  if (action.priority === 'low') return 'LOW'
  return 'NORMAL'
}

export function derivedTaskKind(action: RelayTodayAction): UnifiedTaskKind {
  if (action.kind === 'meeting_coordination') return 'MEETING'
  if (action.kind === 'opportunity_assessment') return 'RESEARCH'
  if (REPLY_SET.has(action.kind)) return 'REPLY'
  if (FOLLOWUP_SET.has(action.kind)) return 'FOLLOW_UP'
  if (action.kind === 'proposal_ready' || action.humanAction === 'RESUME_DRAFT') return 'PROPOSAL'
  if (action.kind === 'connection_dm_due') {
    return action.humanAction === 'SEND_CONNECTION' ? 'CONNECT' : 'SEND_MESSAGE'
  }
  if (action.humanAction === 'RESEARCH' || action.kind === 'high_fit_lead') return 'RESEARCH'
  if (action.kind === 'admin_review' || action.humanAction === 'REVIEW_REFERRAL') return 'REVIEW'
  if (action.kind === 'job_worth_apply') return 'ADMIN'
  return 'REVIEW'
}

export function assignedKindToUnified(kind: string): UnifiedTaskKind {
  switch (kind) {
    case 'ADMIN':
      return 'ADMIN'
    case 'REVIEW':
    case 'REQUEST_UPDATE':
      return 'REVIEW'
    case 'RESEARCH':
      return 'RESEARCH'
    case 'FOLLOW_UP':
      return 'FOLLOW_UP'
    case 'PREPARE_PROPOSAL':
      return 'PROPOSAL'
    case 'CALL':
      // A call is meeting coordination — the one commercial step Today ranks
      // above opportunities and follow-ups.
      return 'MEETING'
    case 'CUSTOM':
    default:
      return 'CUSTOM'
  }
}

// ── Today commercial priority order ──────────────────────────────────────────
// 1 direct meeting coordination → 2 outstanding commitments → 3 genuine
// commercial interest → 4 unanswered actionable questions → 5 active qualified
// opportunities → 6 relevant Upwork opportunities → 7 appropriate follow-ups →
// 8 research/prospecting → 9 coaching.
//
// The stage is commercial value only. Urgency (P0 blocker, P1 live reply, P2
// overdue commitment) still outranks it: a client waiting is never buried under
// a meeting. Raw outreach volume is deliberately absent — a stage is a kind of
// work, never a count.

/** Single mapping from a unified task to its Today commercial stage. */
export function commercialStageForTask(task: {
  kind: UnifiedTaskKind
  source: 'DERIVED' | 'ASSIGNED'
  commercialIntent?: CommercialIntent | null
}): CommercialStage {
  if (task.kind === 'MEETING') return 1
  if (task.source === 'ASSIGNED') return 2
  if (task.kind === 'REPLY') return task.commercialIntent === 'question' ? 4 : 3
  if (task.kind === 'RESEARCH' || task.kind === 'PROPOSAL') return 5
  if (task.kind === 'ADMIN') return 6
  if (task.kind === 'FOLLOW_UP') return 7
  if (task.kind === 'CONNECT' || task.kind === 'SEND_MESSAGE') return 8
  if (task.kind === 'REVIEW') return 9
  // A custom derived task is unrelated work; an assigned one never reaches here.
  return 8
}

/**
 * What the inbound action actually is. A direct question is stage 4; genuine
 * interest is stage 3. Both are replies, so the distinction cannot come from
 * `kind` alone.
 */
export function commercialIntentFromAction(action: RelayTodayAction): CommercialIntent {
  if (action.kind === 'meeting_coordination') return 'commitment'
  const raw = `${action.title} ${action.whatHappened} ${action.whyItMatters}`.toLowerCase()
  if (/\b(asked|asks|question|how much|how many|how long|what budget|when can|when could|can you|could you|do you|does you|is it|are you)\b/.test(raw)) {
    return 'question'
  }
  if (
    action.kind === 'opportunity_assessment'
    || action.kind === 'high_fit_lead'
    || action.kind === 'new_opportunity'
    || action.humanAction === 'OPPORTUNITY_ASSESSMENT'
  ) {
    return 'opportunity'
  }
  return 'interest'
}

export const STAGE_NEXT_ACTION: Record<CommercialStage, string> = {
  1: 'Coordinate the meeting',
  2: 'Deliver the commitment',
  3: 'Reply and qualify the interest',
  4: 'Answer the question',
  5: 'Advance the opportunity',
  6: 'Apply or send the Upwork proposal',
  7: 'Send the follow-up',
  8: 'Research and send the first message',
  9: 'Complete the coaching step',
}

export const STAGE_PREPARATION: Record<CommercialStage, string> = {
  1: 'Confirm the attendee, agenda and timezone; re-read the thread.',
  2: 'Read the commitment, the last thread and the promised date.',
  3: 'Review the inbound evidence and the lead’s context.',
  4: 'Find the exact question and the answer the client needs.',
  5: 'Open the dossier; verify evidence, budget and timeline.',
  6: 'Review the job, the fit evidence and the saved proposal.',
  7: 'Read the last sent message and everything since.',
  8: 'Check the profile, recent activity and ICP fit.',
  9: 'Read the coaching note and the behaviour to practise.',
}

export const STAGE_NEXT_MILESTONE: Record<CommercialStage, string> = {
  1: 'Meeting confirmed on the calendar',
  2: 'Commitment delivered and acknowledged',
  3: 'Interest qualified into a next step',
  4: 'Question answered; next step agreed',
  5: 'Opportunity advanced to proposal',
  6: 'Upwork application or proposal sent',
  7: 'Follow-up sent; reply or next step',
  8: 'Prospect researched; outreach sent',
  9: 'Coaching completed; behaviour applied',
}

/** The three stage-owned presentation fields, so no surface invents its own. */
export function presentationForStage(stage: CommercialStage): {
  nextAction: string
  preparation: string
  nextMilestone: string
} {
  return {
    nextAction: STAGE_NEXT_ACTION[stage],
    preparation: STAGE_PREPARATION[stage],
    nextMilestone: STAGE_NEXT_MILESTONE[stage],
  }
}
