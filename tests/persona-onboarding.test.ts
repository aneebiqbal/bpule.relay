/**
 * Persona onboarding contracts: extraction must never invent facts, and a
 * returning user must resume exactly where they left off.
 */
import { describe, expect, it } from 'vitest'
import { extractIdentityFromSource } from '@/lib/content/onboarding-extract'
import {
  clearOnboardingDraft,
  loadOnboardingDraft,
  ONBOARDING_DRAFT_STORAGE_KEY,
  saveOnboardingDraft,
  type DraftStorage,
} from '@/lib/content/onboarding-evidence'

const BIO = `Sofia Marin is a Senior Frontend Engineer at Northwind Labs.
She built a design system used by 40 engineers and cut bundle size by 38%.
Previously, she led the React migration at Acme Corp from 2018 to 2022.`

class MemoryStorage implements DraftStorage {
  private map = new Map<string, string>()
  getItem(key: string) {
    return this.map.get(key) ?? null
  }
  setItem(key: string, value: string) {
    this.map.set(key, value)
  }
  removeItem(key: string) {
    this.map.delete(key)
  }
}

describe('ONBOARDING_EXTRACTION_NO_INVENTED_FACTS', () => {
  const identity = extractIdentityFromSource(BIO)

  it('reads employers, titles and projects from the source only', () => {
    expect(identity.company).toBe('Northwind Labs')
    expect(identity.role).toMatch(/engineer/i)
    expect(identity.projects.length).toBeGreaterThan(0)
    for (const project of identity.projects) {
      expect(BIO.toLowerCase()).toContain(project.name.toLowerCase())
    }
  })

  it('never fabricates dates or metrics that are absent from the text', () => {
    for (const experience of identity.experiences) {
      expect(experience.date).toBeNull()
    }
    const serialized = JSON.stringify(identity)
    expect(serialized).not.toContain('$1M')
    expect(serialized).not.toContain('10x')
    expect(serialized).not.toContain('Series A')
  })
})

describe('ONBOARDING_RESUME_ROUND_TRIP', () => {
  it('restores step, draft answers, approvals and avoided topics', () => {
    const storage = new MemoryStorage()
    const state = {
      displayName: 'Sofia Marin',
      selectedTerritories: ['design systems', 'frontend architecture'],
      evidenceApprovals: {
        'role:senior-software-engineer': { status: 'approved' as const },
        'company:northwind-labs': { status: 'corrected' as const, value: 'Northwind' },
      },
      topicsToAvoid: ['Acme Corp'],
    }
    saveOnboardingDraft(storage, { step: 'evidence', state })

    const draft = loadOnboardingDraft(storage)
    expect(draft?.step).toBe('evidence')
    expect(draft?.state).toMatchObject(state)
    expect(typeof draft?.savedAt).toBe('string')
  })

  it('rejects malformed drafts and drafts from an older schema version', () => {
    const storage = new MemoryStorage()
    storage.setItem(ONBOARDING_DRAFT_STORAGE_KEY, '{not json')
    expect(loadOnboardingDraft(storage)).toBeNull()

    storage.setItem(
      ONBOARDING_DRAFT_STORAGE_KEY,
      JSON.stringify({ version: 2, step: 'goals', state: {} }),
    )
    expect(loadOnboardingDraft(storage)).toBeNull()
  })

  it('clears the draft after completion', () => {
    const storage = new MemoryStorage()
    saveOnboardingDraft(storage, { step: 'comfort', state: { displayName: 'Sofia' } })
    clearOnboardingDraft(storage)
    expect(loadOnboardingDraft(storage)).toBeNull()
  })
})
