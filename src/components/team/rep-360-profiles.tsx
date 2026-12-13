/**
 * Employee 360 — Profiles.
 *
 * The identities and channels this person operates, their seat on each
 * responsibility (primary / operator / backup) and the canonical operating
 * plan. Assignment is edited here through `RepOperatingPlanView`, the one
 * canonical assignment writer.
 */
import Link from 'next/link'
import { Section } from '@/components/operations/ops-primitives'
import { ChannelBadge } from '@/components/ui/channel-badge'
import { RepOperatingPlanView, type AssignableIdentity } from '@/components/team/rep-operating-plan'
import type { RepOperatingPlan } from '@/lib/operations/rep-operating-plan'

export function RepProfiles({
  repId,
  identities,
  plan,
  assignable,
  canManage,
}: {
  repId: string
  identities: Array<{ id: string; name: string; channel: string | null; profileId: string | null }>
  plan: RepOperatingPlan | null
  assignable: AssignableIdentity[]
  canManage: boolean
}) {
  return (
    <div className="space-y-5">
      <Section
        title="Assigned identities"
        description="The channels this person can send from."
        action={
          <Link href={`/team/${repId}?tab=work`} className="text-[12px] text-graphite hover:text-ink">
            Open work →
          </Link>
        }
      >
        {identities.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line px-3 py-4 text-[13px] text-graphite">
            <p>
              No profiles assigned yet — this person has no channel to send from, so nothing can be credited to them.
            </p>
            {canManage ? (
              <Link
                href="/team/profiles"
                className="mt-2 inline-flex min-h-11 items-center rounded-md border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-bone-raised"
              >
                Assign a profile
              </Link>
            ) : null}
          </div>
        ) : (
          <ul className="divide-y divide-line/70 overflow-hidden rounded-lg border border-line">
            {identities.map((identity) => (
              <li key={identity.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-ink">{identity.name}</p>
                  <p className="mt-0.5 text-[11px] text-stone">
                    {identity.channel ? <ChannelBadge channel={identity.channel} /> : 'Channel unknown'}
                  </p>
                </div>
                {identity.profileId ? (
                  <Link
                    href={`/team/profiles/${identity.profileId}`}
                    className="inline-flex min-h-11 shrink-0 items-center rounded-md border border-line px-2.5 py-1.5 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
                  >
                    Open profile
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Responsibilities" description="Who this person works as, and what is expected today.">
        {plan ? (
          <RepOperatingPlanView repId={repId} plan={plan} identities={assignable} canManage={canManage} />
        ) : (
          <p className="text-[13px] text-graphite">The operating plan could not be loaded.</p>
        )}
      </Section>
    </div>
  )
}
