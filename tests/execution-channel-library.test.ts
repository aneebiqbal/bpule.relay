/**
 * V20 channel library — the researched registry and its default activity seeds.
 *
 * A configured channel must be usable without an application-code change, so
 * the library has to carry real capability metadata and valid default
 * activities for every template the admin can add.
 */
import { describe, expect, it } from 'vitest'
import {
  catalogChannelLabels,
  CHANNEL_TEMPLATES,
  type ActivityCatalog,
  type ExecutionChannel,
} from '@/lib/execution/activity-catalog'
import { libraryActivities } from '@/lib/execution/channel-admin'
import { CHANNEL_CAPABILITIES, CHANNEL_LIBRARY_TEMPLATES, channelCapability } from '@/lib/execution/channel-library'
import { channelLabel } from '@/lib/profiles/channel'

function channel(overrides: Partial<ExecutionChannel>): ExecutionChannel {
  return {
    id: 'chan-1',
    organizationId: null,
    slug: 'contra',
    name: 'Contra',
    description: null,
    template: 'contra',
    operationMode: 'manual_evidence',
    enabled: true,
    identityRequirements: {},
    revision: 1,
    ...overrides,
  }
}

describe('CHANNEL_LIBRARY — researched capabilities', () => {
  it('covers the primary acquisition and marketplace set', () => {
    const slugs = CHANNEL_CAPABILITIES.map((row) => row.slug)
    for (const required of ['linkedin', 'upwork', 'email', 'direct-apply', 'contra', 'fiverr', 'referrals', 'agency-partnerships']) {
      expect(slugs).toContain(required)
    }
    for (const marketplace of ['freelancer', 'peopleperhour', 'guru', 'toptal', 'arc', 'lemon-io', 'malt']) {
      expect(slugs).toContain(marketplace)
    }
  })

  it('carries official documentation and a verification date', () => {
    for (const capability of CHANNEL_CAPABILITIES) {
      expect(capability.officialUrl).toMatch(/^https:\/\//)
      expect(capability.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(capability.eligibility.length).toBeGreaterThan(0)
      expect(capability.restrictions.length).toBeGreaterThan(0)
    }
  })

  it('gives every capability at least one measurable activity', () => {
    for (const capability of CHANNEL_CAPABILITIES) {
      expect(capability.activities.length).toBeGreaterThan(0)
      expect(capability.activities.some((row) => row.targetable)).toBe(true)
    }
  })

  it('resolves by channel slug or template', () => {
    expect(channelCapability('contra')?.name).toBe('Contra')
    expect(channelCapability('lemon_io')?.name).toBe('Lemon.io')
    expect(channelCapability('unknown-channel')).toBeNull()
  })

  it('exposes every library template as a closed template value', () => {
    for (const template of CHANNEL_LIBRARY_TEMPLATES) {
      expect(CHANNEL_TEMPLATES).toContain(template)
    }
  })
})

describe('CHANNEL_LIBRARY — default activity seeds', () => {
  it('seeds valid, editable defaults for a library channel', () => {
    const seeds = libraryActivities('fiverr')
    expect(seeds.length).toBeGreaterThan(0)
    for (const seed of seeds) {
      expect(seed.key).toMatch(/^[a-z][a-z0-9_]{1,63}$/)
      expect(seed.label.length).toBeGreaterThan(0)
      expect(seed.effortMinutes).toBeGreaterThanOrEqual(0)
    }
    expect(seeds.some((seed) => seed.targetable)).toBe(true)
  })

  it('seeds nothing for a fully custom channel', () => {
    expect(libraryActivities('custom')).toEqual([])
  })
})

describe('CHANNEL_LIBRARY — registry-backed naming', () => {
  it('maps channel id and slug to the configured name', () => {
    const catalog: ActivityCatalog = {
      channels: [channel({ id: 'chan-1', slug: 'contra', name: 'Contra', template: 'contra' })],
      definitions: [],
      aliases: [],
    }
    const labels = catalogChannelLabels(catalog)
    expect(labels).toMatchObject({ 'chan-1': 'Contra', contra: 'Contra' })
  })

  it('resolves a configured channel name ahead of the legacy enum fallback', () => {
    expect(channelLabel('other', { 'chan-partner': 'Partner Research' })).toBe('Other')
    expect(channelLabel('chan-partner', { 'chan-partner': 'Partner Research' })).toBe('Partner Research')
    expect(channelLabel('other')).toBe('Other')
  })
})
