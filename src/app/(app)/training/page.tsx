import { redirect } from 'next/navigation'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import {
  TRAINING_CURRICULUM,
  TRAINING_CURRICULUM_KEY,
  TRAINING_CURRICULUM_VERSION,
} from '@/lib/training/curriculum'
import {
  getPublishedCurriculum,
  toTrainingDays,
  trainingCurriculumStamp,
} from '@/lib/training/curriculum-service'
import { curriculumWithProgress, listTrainingProgress } from '@/lib/training/service'
import { TrainingWorkspace } from '@/components/training/training-workspace'
import { RequiredCorrections } from '@/components/training/required-corrections'
import { PageHeader } from '@/components/ui/page-header'

export const dynamic = 'force-dynamic'

/** The BD onboarding workspace — connected to real Relay workflows. */
export default async function TrainingPage() {
  const auth = await getAuthContext()
  if (!auth) redirect('/login')

  const client = await createServerSupabase()
  const [published, progress, corrections] = await Promise.all([
    getPublishedCurriculum(client, auth.orgId),
    listTrainingProgress(client, auth.orgId, auth.repId),
    client
      .from('assigned_tasks')
      .select('id, title, description, due_at, lead_id, status')
      .eq('organization_id', auth.orgId)
      .eq('assignee_rep_id', auth.repId)
      .eq('kind', 'REVIEW')
      .in('status', ['OPEN', 'IN_PROGRESS', 'WAITING'])
      .order('due_at', { ascending: true, nullsFirst: false })
      .limit(20)
      .then((res) => (res.error ? [] : (res.data ?? []))),
  ])
  // A fresh org before the seed falls back to the approved static program.
  const days = published ? toTrainingDays(published) : [...TRAINING_CURRICULUM]

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Growth OS / Training"
        title="BD onboarding"
        description="Eight days, grounded in the actual Relay workflows. Submit each exercise for manager review — you cannot pass yourself."
        meta={
          <span className="inline-flex items-center rounded-full bg-bone-raised px-2.5 py-1 text-[11px] font-medium text-graphite ring-1 ring-line">
            {TRAINING_CURRICULUM_KEY} · v{' '}
            {published ? trainingCurriculumStamp(published.key, published.version) : TRAINING_CURRICULUM_VERSION}
          </span>
        }
      />
      <RequiredCorrections
        items={corrections.map((row) => ({
          id: String(row.id),
          title: String(row.title),
          description: (row.description as string | null) ?? null,
          dueAt: (row.due_at as string | null) ?? null,
          leadId: (row.lead_id as string | null) ?? null,
        }))}
      />
      <TrainingWorkspace
        version={published ? trainingCurriculumStamp(published.key, published.version) : TRAINING_CURRICULUM_VERSION}
        days={days}
        progress={curriculumWithProgress(progress, days)}
      />
    </div>
  )
}
