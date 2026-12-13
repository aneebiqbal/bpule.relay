import { PageHeader } from '@/components/ui/page-header'
import { requireTeamContext } from '@/lib/operations/page-context'
import { loadQualityWorkspace, parseQualityFilters } from '@/lib/quality/directory'
import { QualityWorkspace } from '@/components/quality/quality-workspace'

export const dynamic = 'force-dynamic'

/**
 * Team → Message Quality Review.
 *
 * One workspace over the existing communication-audit authorities: the actual
 * outbound message directory, the rep/manager flags, the bounded learned
 * preferences and the review history. No second feedback system, and no
 * invented quality score for messages nobody has reviewed.
 */
export default async function TeamQualityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const ctx = await requireTeamContext()
  const filters = parseQualityFilters(await searchParams)
  const data = await loadQualityWorkspace(ctx.client, ctx.auth, ctx.scope, filters)

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Team / Message quality"
        title="Message Quality Review"
        description="The actual outbound messages and drafts across your scope, with the canonical weak-message flags and coaching reviews. A flag is a human preference; the won/lost outcome is shown separately. No quality score is computed for unreviewed messages."
      />
      <QualityWorkspace initial={data} />
    </div>
  )
}
