import { requireProductAdmin } from '@/lib/auth/admin-page'
import { createServerSupabase } from '@/lib/supabase/server'
import { ChannelsAdmin } from '@/components/admin/channels-admin'
import { ChannelBadge } from '@/components/ui/channel-badge'

export const dynamic = 'force-dynamic'

interface ChannelLink {
  id: string
  identityName: string
  channel: string
  status: string
}

/** Admin → Work Setup → Channels. The catalog plus the per-channel target surface. */
export default async function AdminChannelsPage() {
  const { authCtx } = await requireProductAdmin()
  const client = await createServerSupabase()

  let channels: ChannelLink[] = []
  if (authCtx?.orgId) {
    const { data, error } = await client
      .from('revenue_identities')
      .select('id, identity_name, channel, status')
      .eq('organization_id', authCtx.orgId)
      .limit(500)
    if (!error) {
      channels = (data ?? []).map((row) => ({
        id: String(row.id),
        identityName: String(row.identity_name ?? 'Unnamed account'),
        channel: String(row.channel ?? 'other'),
        status: String(row.status ?? 'active'),
      }))
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-5 py-10 sm:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Admin · Work Setup</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">Channels</h1>
          <p className="mt-2 max-w-2xl text-sm text-graphite">
            Define what business work exists and exactly what each activity means. Custom channels become usable in
            Work Setup, targets, Rep Today and reporting without an application change.
          </p>
        </div>
      </div>

      {channels.length > 0 && (
        <div className="mt-8">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-stone">Channel targets</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {channels.map((channel) => (
              <a
                key={channel.id}
                href={`/admin/channels/${channel.id}`}
                className="rounded-xl bg-bone p-3 ring-1 ring-line transition-colors hover:bg-bone-raised"
              >
                <div className="flex items-center justify-between gap-2">
                  <ChannelBadge channel={channel.channel} />
                  <span className="text-[10px] uppercase tracking-wide text-stone">{channel.status}</span>
                </div>
                <p className="mt-2 truncate text-[13px] text-ink">{channel.identityName}</p>
                <p className="mt-0.5 text-[11px] text-stone">Edit daily targets →</p>
              </a>
            ))}
          </div>
        </div>
      )}

      <div className="mt-8">
        <ChannelsAdmin />
      </div>
    </div>
  )
}
