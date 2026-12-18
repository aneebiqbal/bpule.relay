import { describe, expect, it } from 'vitest'
import { workspaceActions } from '@/lib/workspace/workspace-actions'

describe('workspaceActions', () => {
  it('sends Upwork to the rapid queue and opportunities, never to a blank page', () => {
    const actions = workspaceActions({ channel: 'upwork', identityId: 'i1', profileId: 'p1' })
    expect(actions[0]).toMatchObject({ id: 'upwork-fresh', href: '/upwork', primary: true })
    expect(actions.map((a) => a.id)).toContain('upwork-opportunities')
  })

  it('sends Email to its own workspace', () => {
    const actions = workspaceActions({ channel: 'email', identityId: 'i1' })
    expect(actions[0]).toMatchObject({ id: 'email-workspace', href: '/revenue/email', primary: true })
  })

  it('sends Direct Apply to discovery, not the Upwork queue', () => {
    const actions = workspaceActions({ channel: 'direct_apply', identityId: 'i1' })
    expect(actions[0].href).toBe('/jobs?view=latest')
    expect(actions[0].href).not.toContain('upwork')
  })

  it('falls back to the configurable record-work form for a custom channel', () => {
    const actions = workspaceActions({ channel: 'other', channelId: 'acme', identityId: 'i1' })
    expect(actions[0]).toMatchObject({ id: 'record-work', href: '/tasks', primary: true })
  })

  it('always exposes activity history and Profile 360 when a profile is linked', () => {
    const actions = workspaceActions({ channel: 'linkedin', identityId: 'i1', profileId: 'p1' })
    expect(actions.map((a) => a.id)).toEqual(['linkedin-profiles', 'activity', 'profile-360'])
    expect(actions.find((a) => a.id === 'activity')?.href).toBe('/reports/activity?profile=i1')
  })

  it('omits Profile 360 when the channel has no linked profile', () => {
    const actions = workspaceActions({ channel: 'email', identityId: 'i1' })
    expect(actions.map((a) => a.id)).not.toContain('profile-360')
  })
})
