import { redirect, notFound } from 'next/navigation'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { getConversation, conversationContext, getOutcome, commercialOutcome } from '@/lib/upwork-os/service'
import { upworkJobFacts } from '@/lib/upwork/match'
import { selectApprovedPortfolio } from '@/lib/upwork/portfolio'
import { buildInterviewPrep } from '@/lib/upwork/interview-prep'
import { assignedProfileName, filterAssignedProfilesByChannel, listAssignedProfiles } from '@/lib/profiles/assigned-profiles'
import { OsNav } from '@/components/upwork-os/os-nav'
import { InterviewWorkspace } from '@/components/upwork-os/interview-workspace'

export const dynamic = 'force-dynamic'

export default async function InterviewPrepPage({ params }: { params: Promise<{ id: string }> }) {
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
  const applicationProfile = upworkAssigned.find((row) => row.profile.id === workspace.application?.personProfileId)
  const profileId = applicationProfile?.profile.id ?? upworkAssigned[0]?.profile.id ?? null

  const evidence = profileId
    ? await store.getProfileEvidence(profileId).catch(() => ({ proofCards: [], proofItems: [] }))
    : { proofCards: [], proofItems: [] }
  const approved = selectApprovedPortfolio(job.requiredSkills ?? [], evidence)
  const prep = buildInterviewPrep(job, upworkJobFacts(job), approved.items)

  const conversation = conversationContext(await getConversation(store, job.id))
  const outcome = commercialOutcome(await getOutcome(store, job.id))
  const inbound = (job.messages ?? []).filter((m) => m.direction === 'inbound')

  return (
    <div className="space-y-5">
      <OsNav
        active="conversations"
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
      <InterviewWorkspace
        jobId={job.id}
        jobTitle={job.title}
        jobDescription={job.description}
        requiredSkills={job.requiredSkills ?? []}
        screeningQuestions={job.screeningQuestions ?? []}
        applicationRequirements={job.applicationRequirements ?? []}
        status={job.status}
        profileName={applicationProfile ? assignedProfileName(applicationProfile) : 'Unknown profile'}
        prep={prep}
        conversation={conversation}
        outcome={outcome}
        messages={inbound.map((message) => ({ id: message.id, body: message.body ?? null, sentAt: message.sentAt }))}
      />
    </div>
  )
}
