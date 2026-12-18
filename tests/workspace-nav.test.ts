import { describe, expect, it } from 'vitest'
import { workspaceNavItems, workspaceChannelName } from '@/lib/navigation/workspace-nav'
import type { RevenueIdentity } from '@/lib/domain/types'

function identity(patch: Partial<RevenueIdentity> & { id: string }): RevenueIdentity {
  return {
    slug: patch.id,
    identityName: patch.identityName ?? patch.id,
    title: null,
    positioning: null,
    profileUrl: null,
    skills: [],
    expertise: [],
    industries: [],
    technologies: [],
    allowedFirstPersonClaims: [],
    forbiddenClaims: [],
    channelRules: {},
    voiceTone: {},
    preferredOpportunityTypes: [],
    proposalPositioning: null,
    profileId: null,
    channel: 'other',
    status: 'active',
    sourceKind: 'manual',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...patch,
  } as RevenueIdentity
}

describe('workspaceNavItems', () => {
  it('puts Upwork and Email ahead of every other assigned channel', () => {
    const items = workspaceNavItems([
      identity({ id: 'li', channel: 'linkedin', identityName: 'LinkedIn' }),
      identity({ id: 'da', channel: 'direct_apply', identityName: 'Direct Apply' }),
      identity({ id: 'em', channel: 'email', identityName: 'Email' }),
      identity({ id: 'up', channel: 'upwork', identityName: 'Upwork' }),
    ])
    expect(items.map((item) => item.channel)).toEqual(['upwork', 'email', 'direct_apply', 'linkedin'])
  })

  it('derives href, channel name and access from the assignment view', () => {
    const items = workspaceNavItems([
      { ...identity({ id: 'up', channel: 'upwork', identityName: 'Upwork', channelId: 'upwork_pro' }), access: 'coverage' },
    ])
    expect(items[0]).toMatchObject({
      id: 'up',
      href: '/workspace/up',
      channel: 'upwork',
      access: 'coverage',
    })
  })

  it('names a configured channel from the registry, never the raw enum', () => {
    const items = workspaceNavItems(
      [identity({ id: 'c1', channel: 'other', identityName: 'Acme Outreach', channelId: 'acme' })],
      { acme: 'Acme Outreach Co.' },
    )
    expect(items[0].channelName).toBe('Acme Outreach Co.')
  })

  it('hides inactive identities so a paused lane cannot be opened', () => {
    const items = workspaceNavItems([
      identity({ id: 'up', channel: 'upwork', status: 'active' }),
      identity({ id: 'old', channel: 'email', status: 'paused' }),
    ])
    expect(items.map((item) => item.id)).toEqual(['up'])
  })

  it('returns an empty list when nothing is assigned', () => {
    expect(workspaceNavItems([])).toEqual([])
  })
})

describe('workspaceChannelName', () => {
  it('falls back to the canonical enum label when the registry has no entry', () => {
    expect(workspaceChannelName({ channel: 'direct_apply' })).toBe('Direct Apply')
  })
})
