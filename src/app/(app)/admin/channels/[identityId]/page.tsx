import { requireProductAdmin } from '@/lib/auth/admin-page'
import { ChannelTargetEditor } from '@/components/team/channel-target-editor'
import { V4Eyebrow } from '@/components/v4/primitives'

export const dynamic = 'force-dynamic'

/**
 * Admin → Channels → one channel.
 *
 * The target editor loads the canonical Work Setup row for this identity and
 * saves through the one canonical write path. Pauses and one-day exceptions are
 * part of the same draft; they never rewrite completed accountability.
 */
export default async function AdminChannelDetailPage({
  params,
}: {
  params: Promise<{ identityId: string }>
}) {
  await requireProductAdmin()
  const { identityId } = await params

  return (
    <div className="mx-auto w-full max-w-5xl px-5 py-10 sm:px-8">
      <V4Eyebrow>Admin · Channels</V4Eyebrow>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">Channel targets</h1>
      <p className="mt-2 max-w-2xl text-sm text-graphite">
        Edit a channel&apos;s daily requirement inline. Changes apply to the channel identity, so every operator
        contributes to the same plan and completed work is never rewritten.
      </p>
      <div className="mt-8">
        <ChannelTargetEditor identityId={identityId} showSeats showSchedule />
      </div>
    </div>
  )
}
