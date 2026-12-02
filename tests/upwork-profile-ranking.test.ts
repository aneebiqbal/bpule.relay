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
import type { Profile } from '@/lib/domain/types'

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
