import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { getDossier } from '@/lib/opportunities/service'
import { DossierDetail } from '@/components/opportunities/dossier-detail'
import { DossierWorkflows } from '@/components/opportunities/dossier-workflows'
import { ActionFeedback } from '@/components/brain/action-feedback'
import { ResearchProgress } from '@/components/research/research-progress'
import { PageHeader } from '@/components/ui/page-header'
import { V4Error } from '@/components/v4/primitives'

export const dynamic = 'force-dynamic'

export default async function OpportunityDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const auth = await getAuthContext()
  if (!auth) notFound()

  let dossier: Awaited<ReturnType<typeof getDossier>> = null
  let reps: Array<{ id: string; name: string }> = []
  let error: string | null = null
  try {
    const client = (await createScoutStore()).getSupabaseClient()
    dossier = await getDossier(client, auth.orgId, id)
    // Managers/admins/owners get the assignee picker; a plain rep assigns to
    // themselves, so the picker defaults to the viewer.
    if (dossier && (auth.isManager || auth.isAdmin || auth.isOwner)) {
      const { data } = await client
        .from('reps')
        .select('id, name')
        .eq('organization_id', auth.orgId)
        .order('name')
        .limit(200)
      reps = ((data ?? []) as Array<{ id: string; name: string }>).map((rep) => ({ id: rep.id, name: rep.name }))
    }
  } catch (err) {
    error = err instanceof Error ? err.message : 'Could not load the opportunity.'
  }

  if (!error && !dossier) notFound()

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-10 sm:px-6 sm:py-14">
      <PageHeader
        eyebrow="Opportunities"
        title={dossier?.company_name ?? 'Opportunity'}
        description={dossier?.title ?? undefined}
        breadcrumb={
          <nav className="flex items-center gap-1.5" aria-label="Breadcrumb">
            <Link href="/opportunities" className="transition-colors hover:text-ink">Opportunities</Link>
            <span aria-hidden>/</span>
            <span className="text-graphite">{dossier?.company_name ?? 'Detail'}</span>
          </nav>
        }
      />
      <div className="mt-6">
        {error ? <V4Error message={error} /> : null}
        {dossier ? <DossierDetail dossier={dossier} /> : null}
        {dossier ? (
          <div className="mt-4">
            <ResearchProgress
              subjectType="opportunity"
              subjectId={dossier.id}
              query={`${dossier.company_name ?? ''} ${dossier.title ?? dossier.recommended_action ?? ''}`.trim()}
              autoStart
            />
          </div>
        ) : null}
        {dossier ? (
          <div className="mt-4 space-y-3 rounded-2xl bg-bone p-4 ring-1 ring-line">
            <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-stone">Connected workflows</p>
            <DossierWorkflows
              dossierId={dossier.id}
              status={dossier.status}
              converted={Boolean(dossier.converted_lead_id)}
              reps={reps}
              currentRepId={auth.repId}
            />
            <ActionFeedback
              recommendationKey={`dossier:${dossier.id}`}
              subjectType="opportunity"
              subjectId={dossier.id}
              before={dossier.recommended_action}
            />
          </div>
        ) : null}
      </div>
    </div>
  )
}
