import { redirect, notFound } from 'next/navigation'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { matchJobOrgWide, freshnessForJob, loadOrgPolicy, listVariants } from '@/lib/upwork-os/service'
import { listAssignedProfiles, filterAssignedProfilesByChannel, assignedProfileName } from '@/lib/profiles/assigned-profiles'
import { OsNav } from '@/components/upwork-os/os-nav'
import { ProposalStudio } from '@/components/upwork-os/proposal-studio'

export const dynamic = 'force-dynamic'

export default async function ProposalStudioPage({ params }: { params: Promise<{ id: string }> }) {
  const store = await createScoutStore()
  const auth = await getAuthContext()
  if (!auth) redirect('/login')
  const { id } = await params

  const workspace = await store.getUpworkWorkspace(id)
  if (!workspace) notFound()
  const job = workspace.job
  if (job.organizationId !== auth.orgId) notFound()

  const assigned = await listAssignedProfiles()
  const upworkAssigned = filterAssignedProfilesByChannel(assigned, 'upwork')
  const profileOptions = upworkAssigned.map((row) => ({ profileId: row.profile.id, name: assignedProfileName(row) }))
  // The candidate set must be the same executable Upwork scope the selector
  // offers. Passing the whole org let a non-Upwork / unassigned profile win the
  // ranking and become the preselected sender.
  const eligibleProfileIds = new Set(upworkAssigned.map((row) => row.profile.id))
  const allSenders = await matchJobOrgWide(
    store,
    job,
    await import('@/lib/relay/routing-context').then((m) =>
      m.loadSenderProfiles(store.getSupabaseClient(), auth.orgId, auth.repId, eligibleProfileIds),
    ),
  )
  const policy = await loadOrgPolicy(store, auth.orgId)
  const freshness = await freshnessForJob(store, job, policy)

  const saved = workspace.proposalVersions[0]
  const variants = (await Promise.all(
    upworkAssigned.map((row) => listVariants(store, row.profile.id).catch(() => [])),
  )).flat()

  return (
    <div className="space-y-5">
      <OsNav
        active="opportunities"
        items={[
          { key: 'today', label: 'Today', href: '/upwork' },
          { key: 'opportunities', label: 'Opportunities', href: '/upwork/opportunities' },
          { key: 'applications', label: 'Applications', href: '/upwork/applications' },
          { key: 'conversations', label: 'Conversations', href: '/upwork/conversations' },
          { key: 'profiles', label: 'Profiles', href: '/upwork/profiles' },
          { key: 'insights', label: 'Insights', href: '/upwork/insights' },
          { key: 'library', label: 'Library', href: '/upwork/library' },
        ]}
      />
      <ProposalStudio
        jobId={job.id}
        jobTitle={job.title}
        jobDescription={job.description}
        requiredSkills={job.requiredSkills ?? []}
        screeningQuestions={job.screeningQuestions ?? []}
        screeningQuestionsState={job.screeningQuestionsState ?? 'unknown'}
        applicationRequirements={job.applicationRequirements ?? []}
        freshness={freshness}
        candidates={allSenders.candidates.map((candidate) => ({
          profileId: candidate.profileId,
          name: candidate.name,
          suitability: candidate.suitability,
          attractiveness: candidate.attractiveness,
          confidence: candidate.confidence,
          recommendation: candidate.recommendation,
          eligible: candidate.eligible,
          keywordOnly: candidate.keywordOnly,
          reasons: candidate.reasons,
          missing: candidate.missing,
        }))}
        profileOptions={profileOptions}
        variants={variants.map((variant) => ({
          id: variant.id,
          title: variant.title,
          appliedAt: variant.applied_at,
          createdAt: variant.created_at,
        }))}
        savedDraft={saved?.proposalText ?? null}
        savedScreeningAnswers={saved?.screeningAnswers ?? []}
        versionCount={workspace.proposalVersions.length}
        application={workspace.application ? { submittedAt: workspace.application.submittedAt, connectsSpent: workspace.application.connectsSpent } : null}
        bestProfileId={allSenders.candidates.find((c) => c.recommendation === 'apply')?.profileId ?? null}
      />
    </div>
  )
}
