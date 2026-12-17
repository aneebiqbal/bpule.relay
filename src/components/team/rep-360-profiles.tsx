/**
 * Employee 360 — Profiles.
 *
 * Channels are grouped under the professional identity they belong to. A person
 * with LinkedIn, Email and Upwork is one person with three accounts — never six
 * profiles. The operating plan remains the single assignment writer.
 */
import Link from 'next/link'
import { OpsAvatar, OpsChip, OpsEmpty, OpsPanel, OpsPanelHeader } from '@/components/ops/kit'
import { ChannelBadge } from '@/components/ui/channel-badge'
import { RepOperatingPlanView, type AssignableIdentity } from '@/components/team/rep-operating-plan'
import type { RepOperatingPlan } from '@/lib/operations/rep-operating-plan'
import type { RepIdentity } from '@/lib/operations/rep-360'

const ROLE_LABEL: Record<string, string> = {
  primary: 'Primary',
  operator: 'Operator',
  coverage: 'Backup',
}

const ROLE_TONE: Record<string, 'accent' | 'cobalt' | 'neutral'> = {
  primary: 'accent',
  operator: 'cobalt',
  coverage: 'neutral',
}

export function RepProfiles({
  repId,
  identities,
  plan,
  assignable,
  canManage,
}: {
  repId: string
  identities: RepIdentity[]
  plan: RepOperatingPlan | null
  assignable: AssignableIdentity[]
  canManage: boolean
}) {
  const roleByIdentity = new Map((plan?.responsibilities ?? []).map((row) => [row.identityId, row.role]))
  // Per-channel requirement progress comes from the same operating-plan rows the
  // plan below renders, so the identity list and the plan cannot disagree.
  const progressByIdentity = new Map((plan?.responsibilities ?? []).map((row) => [row.identityId, row]))
  const people = new Map<string, { key: string; name: string; channels: RepIdentity[] }>()
  for (const identity of identities) {
    const key = identity.personKey ?? identity.id
    const entry = people.get(key) ?? { key, name: identity.personName ?? identity.name, channels: [] }
    entry.channels.push(identity)
    people.set(key, entry)
  }
  const grouped = [...people.values()].sort((a, b) => a.name.localeCompare(b.name))

  return (
    <div className="space-y-4">
      <OpsPanel>
        <OpsPanelHeader
          eyebrow="Profiles"
          title="Professional identities"
          hint={`${grouped.length} ${grouped.length === 1 ? 'person' : 'people'} · ${identities.length} channel ${identities.length === 1 ? 'account' : 'accounts'}`}
          action={
            <Link
              href={`/team/${repId}?tab=work`}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink"
            >
              Open work →
            </Link>
          }
        />
        <div className="mt-4">
          {grouped.length === 0 ? (
            <OpsEmpty title="No profiles assigned" body="Assign a profile before work can be credited to this person.">
              {canManage ? (
                <Link
                  href="/team/profiles"
                  className="inline-flex h-8 items-center rounded-lg bg-ops-surface px-3 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line transition-colors hover:bg-ops-surface-2"
                >
                  Assign a profile
                </Link>
              ) : null}
            </OpsEmpty>
          ) : (
            <ul className="space-y-2">
              {grouped.map((person) => {
                const roles = person.channels.map((channel) => roleByIdentity.get(channel.id)).filter(Boolean) as string[]
                const primary = roles.includes('primary')
                return (
                  <li
                    key={person.key}
                    className="rounded-xl bg-ops-surface p-3 ring-1 ring-ops-line"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <OpsAvatar name={person.name} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-medium text-ops-ink">{person.name}</p>
                          <p className="text-[11px] text-ops-stone">
                            {person.channels.length} {person.channels.length === 1 ? 'channel' : 'channels'}
                            {primary ? ' · primary operator' : roles.length > 0 ? ` · ${ROLE_LABEL[roles[0]] ?? roles[0]}` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {roles.map((role, index) => (
                          <OpsChip key={`${role}-${index}`} tone={ROLE_TONE[role] ?? 'neutral'}>
                            {ROLE_LABEL[role] ?? role}
                          </OpsChip>
                        ))}
                      </div>
                    </div>
                    <ul className="mt-2.5 flex flex-wrap gap-1.5 border-t border-ops-line/70 pt-2.5">
                      {person.channels.map((channel) => (
                        <li
                          key={channel.id}
                          className="inline-flex items-center gap-1.5 rounded-full bg-ops-muted px-2 py-1 text-[11px] text-ops-graphite ring-1 ring-ops-line"
                        >
                          <ChannelBadge channel={channel.channel} channelId={channel.channelId} />
                          <span className="max-w-[160px] truncate">{channel.name}</span>
                          {(() => {
                            const row = progressByIdentity.get(channel.id)
                            if (!row || row.target === 0) return null
                            return (
                              <span className="tabular-nums text-ops-stone" title="Profile completed / requirement">
                                {row.completed}/{row.target}
                              </span>
                            )
                          })()}
                          {channel.profileId ? (
                            <Link
                              href={`/team/profiles/${channel.profileId}`}
                              className="text-ops-accent-ink transition-colors hover:underline"
                              aria-label={`Open profile ${channel.name}`}
                            >
                              ↗
                            </Link>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </OpsPanel>

      <OpsPanel>
        <div className="mt-1">
          {plan ? (
            <RepOperatingPlanView repId={repId} plan={plan} identities={assignable} canManage={canManage} />
          ) : (
            <OpsEmpty title="Operating plan unavailable" body="The assignment plan could not be loaded. Nothing is shown as assigned." />
          )}
        </div>
      </OpsPanel>
    </div>
  )
}