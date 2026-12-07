import { redirect } from 'next/navigation'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import {
  TRAINING_CURRICULUM,
  TRAINING_CURRICULUM_VERSION,
} from '@/lib/training/curriculum'
import { curriculumWithProgress, listTrainingProgress } from '@/lib/training/service'
import { TrainingWorkspace } from '@/components/training/training-workspace'
import { PageHeader } from '@/components/ui/page-header'

export const dynamic = 'force-dynamic'

/** The BD onboarding workspace — connected to real Relay workflows. */
export default async function TrainingPage() {
  const auth = await getAuthContext()
  if (!auth) redirect('/login')

  const client = await createServerSupabase()
  const progress = await listTrainingProgress(client, auth.orgId, auth.repId)

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Growth OS / Training"
        title="BD onboarding"
        description="Eight days, grounded in the actual Relay workflows. Submit each exercise for manager review — you cannot pass yourself."
      />
      <TrainingWorkspace
        version={TRAINING_CURRICULUM_VERSION}
        days={[...TRAINING_CURRICULUM]}
        progress={curriculumWithProgress(progress)}
      />
    </div>
  )
}
