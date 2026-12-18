import { redirect, notFound } from 'next/navigation'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { getDossier, listVariants, loadDemand, loadProfileVariantMetrics } from '@/lib/upwork-os/service'
import { assembleDossier } from '@/lib/upwork-os/dossier'
import { suggestProfileTitles } from '@/lib/upwork-os/market'
import { OsNav, OsPageHeader } from '@/components/upwork-os/os-nav'
import { ProfileWorkspace } from '@/components/upwork-os/profile-workspace'

export const dynamic = 'force-dynamic'

export default async function ProfileDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const store = await createScoutStore()
  const auth = await getAuthContext()
  if (!auth) redirect('/login')
  const { id } = await params

  const profiles = await store.listProfilesByIds([id])
  const profile = profiles[0]
  if (!profile || profile.organizationId !== auth.orgId) notFound()

  const [evidence, dossierRow, variants, demand, variantMetrics] = await Promise.all([
    store.getProfileEvidence(id).catch(() => ({ proofCards: [], proofItems: [] })),
    getDossier(store, id),
    listVariants(store, id),
    loadDemand(store, auth.orgId, 30),
    loadProfileVariantMetrics(store, id),
  ])

  const draft = assembleDossier({
    profile,
    proofCards: evidence.proofCards ?? [],
    proofItems: evidence.proofItems ?? [],
    prior: dossierRow
      ? {
          version: dossierRow.version,
          title: dossierRow.title,
          overview: dossierRow.overview,
          skills: dossierRow.skills,
          employment: dossierRow.employment,
          portfolio: dossierRow.portfolio,
          positioning: dossierRow.positioning,
          communication: dossierRow.communication,
          missing: dossierRow.missing,
        }
      : null,
  })

  const sender = {
    id: profile.id,
    name: profile.displayName ?? profile.fullName ?? profile.label ?? 'Profile',
    role: profile.currentRole ?? profile.headline ?? dossierRow?.title ?? null,
    platform: profile.platform,
    // Title suggestions are channel-agnostic; eligibility is resolved elsewhere.
    channels: [],
    skills: [...(profile.primarySkills ?? []), ...(profile.secondarySkills ?? []), ...(profile.technologies ?? [])],
    industries: profile.industries ?? [],
    proof: (evidence.proofCards ?? []).map((card) => ({ text: card.safeClaim, tags: card.tags ?? [], strong: card.strength === 'strong', verified: card.verified })),
    holders: [],
    accessibleToRep: true,
    knowledgeReady: Boolean((profile.primarySkills ?? []).length || (evidence.proofCards ?? []).length),
  }
  const suggestions = suggestProfileTitles(sender, demand)

  return (
    <div className="space-y-6">
      <OsPageHeader
        eyebrow="Sales / Upwork / Profiles"
        title={profile.displayName ?? profile.fullName ?? profile.label ?? 'Profile'}
        description={`${draft.title} · dossier v${draft.version} · readiness ${draft.overall}/100`}
        actions={
          <span className="rounded-full bg-ops-surface px-3 py-1.5 text-[12px] text-ops-graphite ring-1 ring-ops-line">
            {profile.platform} profile
          </span>
        }
      />
      <OsNav
        active="profiles"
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
      <ProfileWorkspace
        profileId={id}
        profileName={profile.displayName ?? profile.fullName ?? profile.label ?? 'Profile'}
        dossier={{
          ...draft,
          title: draft.title,
          overview: draft.overview,
          skills: draft.skills,
          employment: draft.employment,
          portfolio: draft.portfolio,
          sources: draft.sources,
          positioning: draft.positioning,
          communication: draft.communication,
          missing: draft.missing,
          overall: draft.overall,
          sections: draft.sections,
          targetedQuestions: draft.targetedQuestions,
        }}
        variants={variants.map((variant) => ({
          id: variant.id,
          title: variant.title,
          overview: variant.overview,
          skills: variant.skills,
          rate: variant.rate,
          positioning: variant.positioning,
          proposalStyle: variant.proposal_style,
          appliedAt: variant.applied_at,
          createdAt: variant.created_at,
        }))}
        suggestions={suggestions.map((suggestion) => ({ title: suggestion.title, hypothesis: suggestion.hypothesis, demand: suggestion.demand, evidence: suggestion.evidence, missing: suggestion.missing }))}
        market={demand.top}
        variantMetrics={variantMetrics.map((row) => ({
          variantId: row.variantId,
          label: row.label,
          applications: row.applications,
          replies: row.replies,
          interviews: row.interviews,
          wins: row.wins,
          connects: row.connects,
          replyRate: row.replyRate,
          observationDays: row.observationDays,
          sampleAdequate: row.sampleAdequate,
        }))}
      />
    </div>
  )
}
