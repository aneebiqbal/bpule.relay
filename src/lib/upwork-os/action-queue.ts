/**
 * The rep's daily action queue.
 *
 * One prioritized list ordered by actual business importance, not by capture
 * date. Every action states what to do, why it matters, which profile, the
 * evidence and the next click. Nothing here is a giant saved-job directory.
 *
 * Pure: no database.
 */
import type { RepAction } from './types'
import type { Freshness } from './types'
import type { OrgMatchReport } from './types'

export interface QueueJob {
  id: string
  title: string
  status: string
  ownerRepId: string | null
  createdAt: string
  postedAt?: string | null
  freshness: Freshness
  canonicalScore?: number | null
  connectsCost: number
  requiredSkills: string[]
}

export interface QueueApplication {
  jobId: string
  repId: string | null
  profileId: string | null
  submittedAt: string | null
  firstReplyAt: string | null
  latestReplyAt: string | null
  interviewAt: string | null
  wonAt: string | null
  lostAt: string | null
  connectsSpent: number | null
}

export interface QueueReferral {
  id: string
  jobId: string
  toRepId: string | null
  status: string
  priority: string
  reviewDeadline: string | null
  reason: string
}

export interface QueueProfile {
  profileId: string
  name: string
  missing: string[]
  titleSuggestion: string | null
}

export interface ActionQueueInput {
  repId: string
  isAdmin: boolean
  jobs: QueueJob[]
  applications: QueueApplication[]
  referrals: QueueReferral[]
  profiles: QueueProfile[]
  matchesByJob: Record<string, OrgMatchReport>
  /** Jobs whose proposal is approved/draft-ready but not yet submitted. */
  draftReadyJobIds?: string[]
  now?: Date
}

export function buildActionQueue(input: ActionQueueInput): RepAction[] {
  const actions: RepAction[] = []
  const now = input.now ?? new Date()
  const appByJob = new Map(input.applications.map((a) => [a.jobId, a]))
  const jobById = new Map(input.jobs.map((j) => [j.id, j]))

  const profileName = (id: string | null) => input.profiles.find((p) => p.profileId === id)?.name ?? null

  // 1. Client replies needing attention — the highest-value interruption.
  for (const app of input.applications) {
    const job = jobById.get(app.jobId)
    if (!job) continue
    if (app.firstReplyAt && !app.interviewAt && !app.wonAt && !app.lostAt) {
      const match = input.matchesByJob[app.jobId]
      const profileId = app.profileId ?? match?.bestProfileId ?? null
      actions.push({
        id: `reply:${app.jobId}`,
        kind: 'client_reply',
        jobId: app.jobId,
        jobTitle: job.title,
        profileId,
        profileName: profileName(profileId),
        title: 'Reply to the client',
        why: 'A client reply is warmer than any new job. Answer it before sourcing more.',
        deadline: app.latestReplyAt,
        evidence: `Client wrote ${app.latestReplyAt ? 'most recently ' + relativeDay(app.latestReplyAt, now) : 'back'}; no interview recorded yet.`,
        cta: 'Open conversation',
        href: `/upwork/${app.jobId}`,
        priority: 100,
      })
    }
  }

  // 2. Active interviews.
  for (const app of input.applications) {
    if (!app.interviewAt || app.wonAt || app.lostAt) continue
    const job = jobById.get(app.jobId)
    if (!job) continue
    const match = input.matchesByJob[app.jobId]
    actions.push({
      id: `interview:${app.jobId}`,
      kind: 'interview',
      jobId: app.jobId,
      jobTitle: job.title,
      profileId: app.profileId ?? match?.bestProfileId ?? null,
      profileName: profileName(app.profileId ?? match?.bestProfileId ?? null),
      title: 'Prepare for the interview',
      why: 'An interview is live commercial intent. Prepare evidence, not a script.',
      deadline: app.interviewAt ?? null,
      evidence: 'Interview recorded. Review the client’s requirements and your approved proof.',
      cta: 'Prepare',
      href: `/upwork/${app.jobId}`,
      priority: 95,
    })
  }

  // 3. Offers and negotiations.
  for (const app of input.applications) {
    if (!app.wonAt || app.lostAt) continue
    const job = jobById.get(app.jobId)
    if (!job) continue
    actions.push({
      id: `offer:${app.jobId}`,
      kind: 'offer',
      jobId: app.jobId,
      jobTitle: job.title,
      profileId: app.profileId,
      profileName: profileName(app.profileId),
      title: 'Review the offer',
      why: 'A won contract needs agreed scope, rate and milestones recorded before handoff.',
      deadline: app.wonAt ?? null,
      evidence: 'Contract confirmed. Record the commercial terms to hand off cleanly.',
      cta: 'Record outcome',
      href: `/upwork/${app.jobId}`,
      priority: 90,
    })
  }

  // 4. Strong fresh opportunities.
  for (const job of input.jobs) {
    if (job.status === 'ARCHIVED' || job.status === 'WON' || job.status === 'LOST') continue
    if (appByJob.has(job.id)) continue
    const rapid = job.freshness.state === 'fresh' || job.freshness.state === 'priority'
    const score = job.canonicalScore ?? 0
    if (!rapid || score < 55) continue
    const match = input.matchesByJob[job.id]
    const best = match?.bestProfileId ?? null
    actions.push({
      id: `fresh:${job.id}`,
      kind: 'fresh_opportunity',
      jobId: job.id,
      jobTitle: job.title,
      profileId: best,
      profileName: profileName(best),
      title: 'Strong fresh opportunity',
      why: `${job.freshness.reason} Score ${score}/100.`,
      deadline: job.postedAt ?? null,
      evidence: match?.bestReason ?? 'Fresh job with a strong canonical score.',
      cta: 'Review opportunity',
      href: `/upwork/${job.id}`,
      priority: 80,
    })
  }

  // 5. Referred jobs addressed to this rep.
  for (const referral of input.referrals) {
    if (referral.toRepId && referral.toRepId !== input.repId) continue
    if (referral.status !== 'pending' && referral.status !== 'clarification') continue
    const job = jobById.get(referral.jobId)
    actions.push({
      id: `referral:${referral.id}`,
      kind: 'referral',
      jobId: referral.jobId,
      jobTitle: job?.title ?? 'Referred job',
      profileId: null,
      profileName: null,
      title: referral.status === 'clarification' ? 'Respond to the referral question' : 'Review the referral',
      why: referral.reason,
      deadline: referral.reviewDeadline,
      evidence: `Priority ${referral.priority}. ${job ? job.freshness.reason : ''}`,
      cta: referral.status === 'clarification' ? 'Answer' : 'Accept or decline',
      href: `/upwork/${referral.jobId}`,
      priority: referral.priority === 'urgent' ? 78 : 70,
    })
  }

  // 6. Approved proposals awaiting submission.
  for (const jobId of input.draftReadyJobIds ?? []) {
    const job = jobById.get(jobId)
    if (!job || appByJob.has(jobId)) continue
    actions.push({
      id: `ready:${jobId}`,
      kind: 'approved_proposal',
      jobId,
      jobTitle: job.title,
      profileId: input.matchesByJob[jobId]?.bestProfileId ?? null,
      profileName: profileName(input.matchesByJob[jobId]?.bestProfileId ?? null),
      title: 'Submit the approved proposal',
      why: 'A prepared proposal only spends a Connect when a human submits it on Upwork.',
      deadline: job.postedAt ?? null,
      evidence: 'Draft is ready. Confirm submission on Upwork, then record it here.',
      cta: 'Open proposal',
      href: `/upwork/${jobId}`,
      priority: 60,
    })
  }

  // 7. Profile information required.
  for (const profile of input.profiles) {
    if (profile.missing.length === 0) continue
    actions.push({
      id: `profile-input:${profile.profileId}`,
      kind: 'profile_input',
      jobId: null,
      jobTitle: null,
      profileId: profile.profileId,
      profileName: profile.name,
      title: 'Add missing profile information',
      why: `Missing: ${profile.missing.slice(0, 3).join(', ')}. Incomplete profiles cannot be matched credibly.`,
      deadline: null,
      evidence: `${profile.missing.length} section(s) need evidence.`,
      cta: 'Open profile',
      href: `/upwork/profiles/${profile.profileId}`,
      priority: 50,
    })
  }

  // 8. Profile optimization tasks.
  for (const profile of input.profiles) {
    if (!profile.titleSuggestion) continue
    actions.push({
      id: `profile-opt:${profile.profileId}`,
      kind: 'profile_optimization',
      jobId: null,
      jobTitle: null,
      profileId: profile.profileId,
      profileName: profile.name,
      title: 'Review a positioning variant',
      why: `Suggested title: ${profile.titleSuggestion}. A hypothesis, not a guarantee.`,
      deadline: null,
      evidence: 'Based on captured demand and verified experience.',
      cta: 'Review variant',
      href: `/upwork/profiles/${profile.profileId}`,
      priority: 40,
    })
  }

  // 9. Historical research review.
  const historical = input.jobs.filter((j) => j.status === 'ARCHIVED').length
  if (historical > 0) {
    actions.push({
      id: 'research:library',
      kind: 'research',
      jobId: null,
      jobTitle: null,
      profileId: null,
      profileName: null,
      title: 'Review the historical library',
      why: `${historical} captured job(s) are preserved for market intelligence. They are not in the rapid queue.`,
      deadline: null,
      evidence: 'Captured demand feeds positioning suggestions.',
      cta: 'Open library',
      href: '/upwork/library',
      priority: 20,
    })
  }

  return actions.sort((a, b) => b.priority - a.priority || a.title.localeCompare(b.title))
}

function relativeDay(iso: string, now: Date): string {
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return ''
  const days = Math.floor((now.getTime() - then) / 86_400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  return `${days} days ago`
}
