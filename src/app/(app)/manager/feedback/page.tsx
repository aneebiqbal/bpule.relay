import { redirect } from 'next/navigation'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { listManagerFeedback } from '@/lib/relay/feedback'
import { PageHeader } from '@/components/ui/page-header'
import { V4Panel, V4PanelHeader } from '@/components/v4/primitives'
import { ManagerFeedbackReview } from '@/components/manager/feedback-review'

export const dynamic = 'force-dynamic'

/** Manager communication audit: rep weak-message flags awaiting review. */
export default async function ManagerFeedbackPage() {
  const auth = await getAuthContext()
  if (!auth) redirect('/login')
  if (!(auth.isManager || auth.isAdmin || auth.isOwner)) redirect('/dashboard')

  const client = await createServerSupabase()
  const items = await listManagerFeedback(client, auth)

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Manager / Communication audit"
        title="Weak-message review"
        description="Reps flag generated or sent messages they think are weak. Review the original message, approve a better alternative, add concise coaching, or dismiss the flag. Approvals notify the rep and become an append-only review history. Flags are human preference — the won/lost outcome is shown separately."
      />
      <V4Panel>
        <V4PanelHeader
          eyebrow="Review queue"
          title="Flags across your scope"
          hint="Human preference only — never a business outcome"
          action={<span className="text-[12px] tabular-nums text-stone">{items.length} flag(s)</span>}
        />
        <div className="mt-4">
          <ManagerFeedbackReview items={items} />
        </div>
      </V4Panel>
    </div>
  )
}
