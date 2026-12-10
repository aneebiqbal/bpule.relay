import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { createScoutStore } from '@/lib/store'
import type { ScoutStore } from '@/lib/store/types'
import { getAuthContext } from '@/lib/auth/organization'
import { canOpenLead, resolveOperationalScope } from '@/lib/operations/scope'
import { LeadWorkspaceAsync } from '@/components/lead-workspace-async'
import { LeadLifecycleActions } from '@/components/leads/lead-lifecycle-actions'
import { CommercialLifecycleActions } from '@/components/leads/commercial-lifecycle-actions'
import { LeadDetailSkeleton } from '@/components/sales/lead-detail-skeleton'
import { backLabelForFrom } from '@/components/leads/pipeline-utils'
import type { Profile } from '@/lib/domain/types'

export const dynamic = 'force-dynamic'

interface LeadPageProps {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

const LEAD_TABS = ['conversation', 'tasks', 'activity'] as const

/** Reps the viewer may assign work to — empty for a plain rep. */
async function loadLeadReps() {
  const auth = await getAuthContext()
  if (!auth || (!auth.isManager && !auth.isAdmin && !auth.isOwner)) return []
  const store = await createScoutStore()
  const { data } = await store
    .getSupabaseClient()
    .from('reps')
    .select('id, name')
    .eq('organization_id', auth.orgId)
    .order('name')
    .limit(200)
  return ((data ?? []) as Array<{ id: string; name: string }>).map((rep) => ({ id: rep.id, name: rep.name }))
}

async function loadLeadData(id: string) {
  const auth = await getAuthContext()
  if (!auth) notFound()
  const store = await createScoutStore()
  const scope = await resolveOperationalScope(store.getSupabaseClient(), auth)

  // A denial is indistinguishable from a missing lead — the same 404, no
  // existence leak, no stack trace in the UI.
  let lead = null
  try {
    lead = await store.getLead(id, { repIds: scope.repIds })
  } catch {
    lead = null
  }
  if (!lead) notFound()
  if (!canOpenLead(auth, scope, lead)) notFound()

  // Owner attribution for the context panel — a name, never a raw uuid.
  // The lead's SENDER profile must be in the list even when the viewer is not
  // its owner (e.g. an admin working on the team's behalf): otherwise the
  // workspace reads "Profile not assigned" on a lead that plainly has one.
  // `listProfilesByIds` is org-scoped; `getProfile` is rep-scoped and returns
  // null for a colleague's profile, which is exactly the case we must cover.
  //
  // Only the send counters are needed here — the rep's whole owned queue is
  // NOT. Loading it made an authorized, existing lead fall through to the
  // generic "Try again" error screen whenever that heavy read failed
  // (BUG-51). `getSendSummary` reads two small aggregates instead, and every
  // decorative read is fault-tolerant so it can never take the record down.
  const [profiles, sendSummary, owner, senderProfiles, operating, assignments, coverage] = await Promise.all([
    store.listProfiles().catch(() => []),
    store.getSendSummary().catch(() => ({ todaySends: 0, dailyLimit: 0 })),
    lead.ownerRepId ? store.getRepInfo(lead.ownerRepId).catch(() => null) : Promise.resolve(null),
    lead.senderProfileId
      ? store.listProfilesByIds([lead.senderProfileId]).catch(() => [])
      : Promise.resolve([]),
    (store as Partial<ScoutStore>).getOperatingPolicy?.().catch(() => null),
    // Delegation seats so a colleague's authorised send is not shown as a conflict.
    store.listIdentityAssignments?.().catch(() => [] as Array<{ revenueIdentityId: string; repId: string }>),
    store.listActiveCoverage?.().catch(() => [] as Array<{ profileId: string; repId: string }>),
  ])
  const senderProfile = senderProfiles[0] ?? null
  // Decorative read: a failure here must never take the authorized record down.
  let suppressedIds: ReadonlySet<string> = new Set<string>()
  try {
    suppressedIds = await store.getSuppressedLeadIds()
  } catch {
    suppressedIds = new Set<string>()
  }
  const mergedProfiles =
    senderProfile && !(profiles as Profile[]).some((profile) => profile.id === senderProfile.id)
      ? [...profiles, senderProfile]
      : profiles
    ? [...profiles, senderProfile]
    : profiles

  return {
    lead,
    profiles: mergedProfiles,
    dailyLimit: sendSummary.dailyLimit,
    todaySends: sendSummary.todaySends,
    ownerName: owner?.name ?? null,
    timezone: operating?.timezone ?? 'UTC',
    assignments,
    coverage,
    suppressed: suppressedIds.has(lead.id),
  }
}

export default async function LeadPage({ params, searchParams }: LeadPageProps) {
  const { id } = await params
  const dataPromise = loadLeadData(id)
  const reps = await loadLeadReps()
  const raw = await searchParams
  const rawTab = Array.isArray(raw.tab) ? raw.tab[0] : raw.tab
  const initialTab = LEAD_TABS.includes(rawTab as (typeof LEAD_TABS)[number])
    ? (rawTab as (typeof LEAD_TABS)[number])
    : 'overview'
  // The list this lead was opened from, so "back" restores its filters.
  const rawFrom = Array.isArray(raw.from) ? raw.from[0] : raw.from
  const backHref = typeof rawFrom === 'string' && rawFrom.trim() ? rawFrom : null

  return (
    <Suspense fallback={<LeadDetailSkeleton />}>
      <div className="space-y-4">
        <LeadWorkspaceAsync
          dataPromise={dataPromise}
          initialTab={initialTab}
          now={Date.now()}
          reps={reps}
          backHref={backHref}
          backLabel={backLabelForFrom(backHref)}
        />
        <LeadLifecycleActions leadId={id} reps={reps} />
        <CommercialLifecycleActions leadId={id} />
      </div>
    </Suspense>
  )
}
