/**
 * Profession fixture integrity.
 *
 * The fixtures must stay aligned with the research layer's eight profession keys
 * and must always carry enough approved evidence for the evaluation suite:
 * at least one real-sounding metric and one firsthand project per persona.
 */
import { describe, expect, it } from 'vitest'
import { extractMetricClaims } from '@/lib/content/intelligence/v2/post-quality'
import { listProfessions } from '@/lib/content/research/professions'
import { EDITORIAL_SCENARIOS } from './fixtures/editorial-scenarios'
import { PROFESSION_FIXTURES, PROFESSION_KEYS } from './fixtures/professions'

const FIRSTHAND_PROJECT =
  /\b(I|we|my team|our team)\s+(?:\w+\s+){0,3}?(built|rebuilt|redesigned|shipped|launched|cut|reduced|increased|grew|improved|delivered|led|created|designed|rewrote|migrated|deployed|fixed|saved|generated|reached|doubled|tripled|hit|learned|scaled|automated|eliminated|removed|introduced|started|killed|spent|ran|measured|replaced|closed|wrote|filled|published|negotiated|reported|targeted|produced|carried|compounded|renewed|approved|asked|changed|kept|sourced|lifted|dropped|held|hired)\b/i

describe('profession fixtures', () => {
  it('covers exactly the eight research profession keys', () => {
    expect([...PROFESSION_KEYS].sort()).toEqual([...listProfessions()].sort())
    expect(PROFESSION_KEYS).toHaveLength(8)
  })

  it('gives every persona a role, seniority, audience and avoided topics', () => {
    for (const key of PROFESSION_KEYS) {
      const profile = PROFESSION_FIXTURES[key]
      expect(profile.key, key).toBe(key)
      expect(profile.role.trim().length, `${key} role`).toBeGreaterThan(0)
      expect(profile.seniority.trim().length, `${key} seniority`).toBeGreaterThan(0)
      expect(profile.audience.trim().length, `${key} audience`).toBeGreaterThan(0)
      expect(profile.topicsToAvoid.length, `${key} topicsToAvoid`).toBeGreaterThan(0)
      for (const topic of profile.topicsToAvoid) {
        expect(topic.trim().length, `${key} topic`).toBeGreaterThan(0)
        expect(topic, `${key} topic should be trimmed`).toBe(topic.trim())
      }
    }
  })

  it('gives every persona at least one metric fact and one firsthand project', () => {
    for (const key of PROFESSION_KEYS) {
      const facts = PROFESSION_FIXTURES[key].approvedFacts
      expect(facts.length, `${key} facts`).toBeGreaterThan(0)
      const withMetric = facts.some((fact) => extractMetricClaims(fact.text).length > 0)
      const firsthand = facts.some((fact) => FIRSTHAND_PROJECT.test(fact.text))
      expect(withMetric, `${key} needs a metric fact`).toBe(true)
      expect(firsthand, `${key} needs a firsthand project fact`).toBe(true)
    }
  })

  it('has at least four scenarios for each profession and no duplicate ids', () => {
    const ids = new Set<string>()
    for (const scenario of EDITORIAL_SCENARIOS) {
      expect(ids.has(scenario.id), `duplicate id ${scenario.id}`).toBe(false)
      ids.add(scenario.id)
      expect(PROFESSION_FIXTURES[scenario.profession], scenario.id).toBeDefined()
    }
    for (const key of PROFESSION_KEYS) {
      const count = EDITORIAL_SCENARIOS.filter((scenario) => scenario.profession === key).length
      expect(count, `${key} scenario count`).toBeGreaterThanOrEqual(4)
    }
  })
})
