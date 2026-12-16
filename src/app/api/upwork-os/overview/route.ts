import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, loadOrgUpworkSenders } from '@/lib/upwork-os/api-context'
import {
  loadOrgPolicy,
  buildRepQueue,
  loadDemand,
  summarizeApplications,
  loadConnectsLedger,
  listDossiers,
  listReferrals,
  matchJobOrgWide,
} from '@/lib/upwork-os/service'
import { readUpworkJobFacts } from '@/lib/upwork/facts'
import type { UpworkJob } from '@/lib/domain/types'
import { isRelevantJob } from '@/lib/upwork-os/relevance'

export const dynamic = 'force-dynamic'

/**
 * GET /api/upwork-os/overview — the rep/admin command center in one read.
 */
export async function GET() {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  const { store, authCtx } = ctx
  const isAdmin = Boolean(authCtx.isAdmin || authCtx.isOwner)

  try {
    const policy = await loadOrgPolicy(store, authCtx.orgId)
    const senders = await loadOrgUpworkSenders(store, authCtx)
    const [jobs, applications, referrals, dossiers, ledger, demand] = await Promise.all([
      store.listUpworkJobs({ includeArchived: true, repIds: isAdmin ? null : undefined }),
      store.listUpworkApplications({ repIds: isAdmin ? [] : [authCtx.repId], includeArchived: false }),
      listReferrals(store, authCtx.orgId),
      listDossiers(store, authCtx.orgId),
      loadConnectsLedger(store, authCtx.orgId),
      loadDemand(store, authCtx.orgId, 30),
    ])

    const matchesByJob: Record<string, Awaited<ReturnType<typeof matchJobOrgWide>>> = {}
    for (const job of jobs.slice(0, 40)) {
      try {
        matchesByJob[job.id] = await matchJobOrgWide(store, job, senders)
      } catch {
        matchesByJob[job.id] = { jobId: job.id, candidates: [], bestProfileId: null, bestReason: null, comparisonReady: false, generatedAt: new Date().toISOString() }
      }
    }

    const queue = await buildRepQueue(store, authCtx, senders)
    const connects = summarizeApplications(applications, ledger)

    const opportunities = jobs
      .filter((job) => job.status !== 'ARCHIVED' && job.status !== 'WON' && job.status !== 'LOST')
      .map((job) => ({
        job,
        facts: safeFacts(job),
        matches: matchesByJob[job.id] ?? null,
      }))
      .sort((a, b) => (b.job.canonicalScore ?? b.job.score ?? 0) - (a.job.canonicalScore ?? a.job.score ?? 0))
      .slice(0, 12)

    const profiles = senders.map((sender) => {
      const dossier = dossiers.find((d) => d.profile_id === sender.id)
      return {
        id: sender.id,
        name: sender.name ?? sender.id,
        role: sender.role,
        platform: sender.platform,
        knowledgeReady: sender.knowledgeReady,
        skills: sender.skills.slice(0, 12),
        proofCount: sender.proof.length,
        verifiedProof: sender.proof.filter((p) => p.verified).length,
        dossier: dossier
          ? { version: dossier.version, title: dossier.title, overall: null, missing: dossier.missing, reviewStatus: dossier.review_status }
          : null,
      }
    })

    const summary = {
      captured: jobs.length,
      relevant: jobs.filter((job) => isRelevantJob(job)).length,
      needsAction: queue.length,
      referrals: referrals.length,
      submissions: applications.length,
      replies: applications.filter((a) => a.firstReplyAt).length,
      interviews: applications.filter((a) => a.interviewAt).length,
      contracts: applications.filter((a) => a.wonAt).length,
      connects: connects.confirmedConnects + connects.confirmedBoost,
      costPerReply: connects.costPerReply,
      costPerInterview: connects.costPerInterview,
      costPerAcquisition: connects.costPerAcquisition,
      capturedDemand: demand.jobsConsidered,
    }

    return NextResponse.json({
      policy,
      isAdmin,
      repId: authCtx.repId,
      summary,
      queue,
      opportunities,
      profiles,
      market: demand.top,
      connects,
      playbookVersion: 'upwork_playbook_v1',
    })
  } catch (error) {
    return serverError(error)
  }
}

function safeFacts(job: UpworkJob) {
  try {
    return readUpworkJobFacts(job.rawInput ?? [job.title, job.description].filter(Boolean).join('\n'))
  } catch {
    return null
  }
}
