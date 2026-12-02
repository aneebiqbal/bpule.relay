/**
 * BUG-53 — persisted profile knowledge must survive the store mapper.
 *
 * The import/enrichment pipeline writes secondary_skills, technologies,
 * specialties, service_capabilities and industries, but `mapProfile` dropped
 * them. Every consumer that reads a profile through the store therefore saw an
 * empty knowledge model: sender routing scored those profiles 0, the Analyzer's
 * "profile data incomplete" check falsely reported missing skills, and the
 * Upwork proposal ranker fell back to the headline alone.
 */
import { describe, expect, it } from 'vitest'
import { mapProfile } from '@/lib/store/supabase-store'

const ROW = {
  id: 'p1',
  rep_id: 'r1',
  organization_id: 'o1',
  platform: 'upwork',
  label: 'Aneeb · Upwork',
  profile_url: null,
  headline: null,
  cv_path: null,
  created_at: '2026-01-01T00:00:00Z',
  full_name: 'Aneeb',
  display_name: 'Aneeb',
  current_role: 'Engineer',
  company: 'Acme',
  location: 'Lahore',
  bio: 'bio',
  professional_summary: 'summary',
  seniority: 'senior',
  years_experience: '6.5',
  primary_skills: ['React'],
  secondary_skills: ['Node.js'],
  technologies: ['PostgreSQL'],
  industries: ['fintech'],
  service_capabilities: ['web'],
  specialties: ['payments'],
  positioning: 'positioning',
  differentiators: ['fast'],
  languages: ['en'],
  profile_confidence: '0.82',
  readiness: 'ready',
  ai_context: { foo: 'bar' },
  archived_at: null,
  source_count: 3,
  proof_count: 4,
}

describe('profile mapper keeps structured knowledge (BUG-53)', () => {
  it('maps every Profile-declared field', () => {
    const profile = mapProfile(ROW)
    expect(profile.secondarySkills).toEqual(['Node.js'])
    expect(profile.technologies).toEqual(['PostgreSQL'])
    expect(profile.serviceCapabilities).toEqual(['web'])
    expect(profile.industries).toEqual(['fintech'])
    expect(profile.specialties).toEqual(['payments'])
    expect(profile.differentiators).toEqual(['fast'])
    expect(profile.languages).toEqual(['en'])
    expect(profile.company).toBe('Acme')
    expect(profile.location).toBe('Lahore')
    expect(profile.seniority).toBe('senior')
    expect(profile.yearsExperience).toBe(6.5)
    expect(profile.profileConfidence).toBe(0.82)
    expect(profile.readiness).toBe('ready')
    expect(profile.sourceCount).toBe(3)
    expect(profile.proofCount).toBe(4)
    expect(profile.positioning).toBe('positioning')
  })

  it('degrades safely on a legacy row with only the original columns', () => {
    const legacy = mapProfile({ ...ROW, technologies: undefined, secondary_skills: undefined, industries: undefined })
    expect(legacy.technologies).toEqual([])
    expect(legacy.secondarySkills).toEqual([])
    expect(legacy.industries).toEqual([])
    expect(legacy.readiness).toBe('ready')
    expect(legacy.sourceCount).toBe(3)
  })

  it('defaults readiness and counters when the columns are absent', () => {
    const sparse = mapProfile({ id: 'p2', rep_id: 'r1', organization_id: 'o1', platform: 'linkedin', created_at: '2026-01-01T00:00:00Z' })
    expect(sparse.readiness).toBe('needs_source')
    expect(sparse.sourceCount).toBe(0)
    expect(sparse.proofCount).toBe(0)
    expect(sparse.primarySkills).toEqual([])
  })
})
