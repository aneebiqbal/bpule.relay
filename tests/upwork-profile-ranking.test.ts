/**
 * BUG-53 — an Upwork profile must be scored from its real knowledge.
 *
 * The ranker read only `headline`, so a profile with rich primary_skills,
 * technologies, specialties and proof cards scored 0 whenever its headline was
 * short or empty. `mapProfile` now supplies those columns; the ranker must use
 * them.
 */
import { describe, expect, it } from 'vitest'
import { rankProfilesForOpportunityForUpwork } from '@/app/api/upwork/jobs/[id]/generate/route'
import { matchProfilesToJob } from '@/lib/upwork/score'
import type { Profile } from '@/lib/domain/types'
import type { SenderProfile } from '@/lib/relay/sender-routing-engine'

function profile(over: Partial<Profile>): Profile {
  return {
    id: 'p1',
    repId: 'r1',
    organizationId: 'o1',
    platform: 'upwork',
    label: 'Aneeb · Upwork',
    profileUrl: null,
    headline: null,
    cvPath: null,
    createdAt: '2026-01-01T00:00:00Z',
    ...over,
  }
}

const JOB = { requiredSkills: ['React', 'Node', 'PostgreSQL'], description: 'Rebuild a storefront.' }

describe('Upwork profile ranking uses structured knowledge (BUG-53)', () => {
  it('scores a profile whose headline is empty but whose skills are populated', async () => {
    const store = { listProofCards: async () => [] }
    const [match] = await rankProfilesForOpportunityForUpwork(
      JOB,
      [profile({ primarySkills: ['React', 'Node', 'PostgreSQL'] })],
      store as never,
    )
    expect(match).toBeDefined()
    expect(match!.matchScore).toBeGreaterThan(0)
  })

  it('scores technologies and proof tags, not only the declared skills', async () => {
    const store = {
      listProofCards: async () => [
        {
          id: 'pc1',
          organizationId: 'o1',
          profileId: 'p1',
          capability: 'Storefront rebuild',
          strength: 'strong',
          safeClaim: 'React and Node storefront',
          sourceType: 'client_work',
          tags: ['react', 'node'],
          verified: true,
          forbiddenClaims: [],
          createdAt: '2026-01-01T00:00:00Z',
        } as never,
      ],
    }
    const [match] = await rankProfilesForOpportunityForUpwork(
      JOB,
      [profile({ technologies: ['React', 'Node'], primarySkills: [] })],
      store as never,
    )
    expect(match!.matchScore).toBeGreaterThan(0)
  })
})

describe('the ranked set equals the selectable set (BUG-53d)', () => {
  const facts = { title: 'React Storefront', descriptionText: 'React and Node work', skills: ['React', 'Node'] } as never

  function sender(id: string, platform: 'linkedin' | 'upwork', channels?: SenderProfile['channels']): SenderProfile {
    return {
      id,
      personId: id,
      name: id,
      role: null,
      platform,
      channels: channels ?? [platform],
      skills: ['React', 'Node'],
      industries: [],
      proof: [],
      holders: [],
      accessibleToRep: true,
      knowledgeReady: true,
    }
  }

  it('includes an assigned Upwork identity even when its platform column says linkedin', () => {
    const eligible = new Set(['p-assigned'])
    const result = matchProfilesToJob(facts, [sender('p-assigned', 'linkedin', ['upwork']), sender('p-other', 'upwork')], null, eligible)
    expect(result.rankings.map((row) => row.senderId)).toEqual(['p-assigned'])
  })

  it('excludes a profile the actor may not use, even if its platform says upwork', () => {
    const eligible = new Set(['p-assigned'])
    const result = matchProfilesToJob(facts, [sender('p-assigned', 'upwork'), sender('p-other', 'upwork')], null, eligible)
    expect(result.rankings.map((row) => row.senderId)).toEqual(['p-assigned'])
  })
})
