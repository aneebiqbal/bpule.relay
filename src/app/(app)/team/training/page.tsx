import { redirect } from 'next/navigation'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { listTeamTraining } from '@/lib/training/service'
import { listVersions, trainingCurriculumStamp } from '@/lib/training/curriculum-service'
import { TRAINING_CURRICULUM_VERSION } from '@/lib/training/curriculum'
import { PageHeader } from '@/components/ui/page-header'
import { V4Panel, V4PanelHeader, V4Chip } from '@/components/v4/primitives'
import { TeamTrainingReview } from '@/components/training/team-training-review'
import { ManagerReviewQueue } from '@/components/training/manager-review-queue'
import { CoachingSignals } from '@/components/training/coaching-signals'
import { loadCoachingSignals } from '@/lib/training/coaching-signals'
import { CurriculumManager } from '@/components/training/curriculum-manager'
import { TeamWorkload } from '@/components/training/team-workload'

export const dynamic = 'force-dynamic'

/** Manager readiness across the eight-day onboarding program. */
export default async function TeamTrainingPage() {
  const auth = await getAuthContext()
  if (!auth) redirect('/login')
  if (!(auth.isManager || auth.isAdmin || auth.isOwner)) redirect('/dashboard')

  const client = await createServerSupabase()
  const [team, versions, coaching] = await Promise.all([
    listTeamTraining(client, auth.orgId),
    listVersions(client, auth.orgId),
    loadCoachingSignals(client, auth.orgId).catch(() => []),
  ])
  const published = versions.find((entry) => entry.status === 'published') ?? null
  // Rows counted against the published curriculum — progress survives new versions.
  const preservedProgress = team.reduce((count, row) => count + row.readiness.started, 0)

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Team / Training"
        title="Onboarding readiness"
        description="Progress, submitted work and coaching flags across the eight-day program. Open a rep to review and score their exercises."
      />

      <div className="flex flex-wrap gap-2">
        <V4Chip tone="neutral">v {published ? trainingCurriculumStamp(published.key, published.version) : TRAINING_CURRICULUM_VERSION}</V4Chip>
        <V4Chip tone="info">{team.length} reps</V4Chip>
        <V4Chip tone="success">{preservedProgress} progress rows preserved</V4Chip>
      </div>

      <V4Panel>
        <V4PanelHeader
          eyebrow="Readiness"
          title="Team progress"
          hint="Weak days are days with no progress, or work still awaiting review"
        />
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-line text-[10px] uppercase tracking-[0.14em] text-stone">
                <th className="py-2 pr-3 font-medium">Rep</th>
                <th className="py-2 pr-3 font-medium">Started</th>
                <th className="py-2 pr-3 font-medium">Submitted</th>
                <th className="py-2 pr-3 font-medium">Passed</th>
                <th className="py-2 pr-3 font-medium">Coaching</th>
                <th className="py-2 pr-3 font-medium">Readiness</th>
                <th className="py-2 font-medium">Weak days</th>
              </tr>
            </thead>
            <tbody>
              {team.length === 0 ? (
                <tr><td colSpan={7} className="py-6 text-center text-graphite">No reps in this organization yet.</td></tr>
              ) : (
                team.map((row) => (
                  <tr key={row.repId} className="border-b border-line/60 last:border-0">
                    <td className="py-2.5 pr-3 font-medium text-ink">{row.name}</td>
                    <td className="py-2.5 pr-3 tabular-nums text-graphite">{row.readiness.started}/{row.readiness.total}</td>
                    <td className="py-2.5 pr-3 tabular-nums text-graphite">{row.readiness.submitted}</td>
                    <td className="py-2.5 pr-3 tabular-nums text-ink">{row.readiness.passed}</td>
                    <td className="py-2.5 pr-3">
                      {row.readiness.needsCoaching > 0
                        ? <V4Chip tone="danger">{row.readiness.needsCoaching}</V4Chip>
                        : <span className="text-graphite">0</span>}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-2">
                        <div className="h-1 w-20 overflow-hidden rounded-full bg-bone">
                          <div
                            className="h-full rounded-full bg-status-success"
                            style={{ width: `${row.readiness.pct}%` }}
                          />
                        </div>
                        <span className="font-mono text-[11px] text-graphite">{row.readiness.pct}%</span>
                      </div>
                    </td>
                    <td className="py-2.5 text-graphite">
                      {row.readiness.weakDays.length === 0 ? '—' : row.readiness.weakDays.map((day) => `D${day}`).join(', ')}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </V4Panel>

      <TeamWorkload />

      <CoachingSignals signals={coaching} />

      <CurriculumManager preservedProgress={preservedProgress} />

      <V4Panel>
        <V4PanelHeader
          eyebrow="Review queue"
          title="Awaiting your score"
          hint="Submitted exercises oldest first — a score stays null until you review it"
        />
        <ManagerReviewQueue />
      </V4Panel>

      <V4Panel>
        <V4PanelHeader
          eyebrow="Review"
          title="Score and coach"
          hint="A trainee submits; you score. Reviews are reversible."
        />
        <TeamTrainingReview team={team.map((row) => ({ repId: row.repId, name: row.name }))} />
      </V4Panel>

      <V4Panel>
        <V4PanelHeader eyebrow="Policy" title="How scoring works" />
        <div className="mt-3 space-y-1.5 text-[13px] text-graphite">
          <p>· A score is null until a manager reviews it — a trainee can never mark themselves ready.</p>
          <p>· Exercises marked <span className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">needs coaching</span> appear as the rep&apos;s weak days.</p>
          <p>· Day 8 is the practical assessment and should be reviewed before a rep owns a live pipeline.</p>
        </div>
      </V4Panel>
    </div>
  )
}
