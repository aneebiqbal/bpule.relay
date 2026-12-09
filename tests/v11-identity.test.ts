/**
 * V11 — identity integrity.
 *
 * The confirmed failure: a style card stored "Hi <sender name>" and every
 * writer produced "Hi Dawood Vlad" for a recipient named Vlad. These tests pin
 * the contract: the recipient's name comes only from recipient fields, the
 * greeting word is bare, an unknown/ambiguous name omits the salutation, and a
 * name that belongs to someone else is a validation failure.
 */
import { describe, expect, it } from 'vitest'
import { resolveRecipientIdentity, resolveSendingIdentity } from '@/lib/identity/contract'
import {
  normalizeGreetingWord,
  recipientFirstName,
  stripNameFromGreeting,
  validateRecipientGreeting,
} from '@/lib/identity/greeting'
import { normalizeClientGreeting, type DraftInput } from '@/lib/ai/draft'
import { buildMinimalV2Canonical, splitIdentityAndBody } from '@/lib/intelligence-v3/bridge'
import { readSourceFacts } from '@/lib/intelligence-v3/source-facts-model'
import { extractTitle } from '@/lib/intelligence-v2/extraction-pipeline'
import { injectStyleCard } from '@/lib/style/inject'
import { normalizeCard } from '@/lib/style/calibrate'
import { DEFAULT_QUIZ, styleCardFromQuiz } from '@/lib/style/quiz'
import { genomeCacheKey } from '@/lib/content/intelligence/genome'
import { cacheKey } from '@/lib/ai/runtime'
import type { StyleCard } from '@/lib/domain/types'

function draftInput(recipient: string | null, greeting: string | null = 'Hi Dawood'): DraftInput {
  return {
    leadId: 'lead-1',
    lead: { contactName: recipient },
    extracted: { name: recipient },
    styleCard: { greeting },
  } as unknown as DraftInput
}

const CARD: StyleCard = {
  contractions: 'sometimes',
  formality: 3,
  sentence_length: 'medium',
  punctuation: 'standard',
  openers: 'statement',
  emoji_use: 'none',
  greeting: 'Hi Dawood',
  sign_off: 'Best',
  never_words: [],
  preferred_words: [],
  summary: '',
}

describe('greeting word normalization', () => {
  it('reduces a greeting with a name to a bare word', () => {
    expect(normalizeGreetingWord('Hi Dawood')).toBe('Hi')
    expect(normalizeGreetingWord('hey,')).toBe('Hey')
    expect(normalizeGreetingWord('Hello Aneeb')).toBe('Hello')
    expect(normalizeGreetingWord('Good morning')).toBe('Good morning')
  })

  it('defaults unknown or empty input to Hi', () => {
    expect(normalizeGreetingWord('')).toBe('Hi')
    expect(normalizeGreetingWord('Salaam')).toBe('Hi')
  })

  it('strips a name from a greeting line', () => {
    expect(stripNameFromGreeting('Hi Dawood, hope this helps')).toBe('Hi, hope this helps')
    expect(stripNameFromGreeting('Hi Dawood')).toBe('Hi')
    expect(stripNameFromGreeting('Hi Dawood Vlad, hope this helps')).toBe('Hi, hope this helps')
    expect(stripNameFromGreeting('Hello Aneeb — noticed your post')).toBe('Hello, noticed your post')
    expect(stripNameFromGreeting('Hi team, thanks for the reply')).toBe('Hi, thanks for the reply')
  })
})

describe('recipient first name', () => {
  it.each([
    ['Vlad Petrov', 'Vlad'],
    ['Jean-Luc Picard', 'Jean-Luc'],
    ["Sean O'Brien", 'Sean'],
    ['José Luis García', 'José'],
    ['Ana de la Cruz', 'Ana'],
    ['Smith, John', 'John'],
    ['Dr. Ahmad Israr', 'Ahmad'],
  ])('%s → %s', (full, first) => {
    expect(recipientFirstName(full)).toBe(first)
  })

  it.each([
    ['J. Petrov'],
    ['J.R. Petrov'],
    ['van der Meer'],
    [''],
    [null],
  ])('ambiguous %s → null', (full) => {
    expect(recipientFirstName(full)).toBeNull()
  })
})

describe('normalizeClientGreeting', () => {
  it('never opens with the sender name and addresses the recipient', () => {
    const out = normalizeClientGreeting('Hi Dawood — noticed the Acme work', draftInput('Vlad Petrov'))
    expect(out).toBe('Hi Vlad, noticed the Acme work')
    expect(out).not.toContain('Dawood')
  })

  it('replaces a wrong recipient name with the canonical one', () => {
    const out = normalizeClientGreeting('Hi Aneeb, quick note', draftInput('Vlad Petrov', 'Hey'))
    expect(out).toBe('Hey Vlad, quick note')
  })

  it('adds the salutation when the model omitted it', () => {
    expect(normalizeClientGreeting('noticed the Acme work', draftInput('Vlad Petrov'))).toBe(
      'Hi Vlad, noticed the Acme work',
    )
  })

  it('omits the salutation when the recipient name is unknown or ambiguous', () => {
    const unknown = normalizeClientGreeting('Hi Dawood, noticed the Acme work', draftInput(null))
    expect(unknown).toBe('noticed the Acme work')
    expect(unknown).not.toMatch(/^hi\b/i)

    const initial = normalizeClientGreeting('Hi J., noticed the Acme work', draftInput('J. Petrov'))
    expect(initial).toBe('noticed the Acme work')
  })
})

describe('validateRecipientGreeting', () => {
  it('accepts the recipient first name or full name', () => {
    expect(validateRecipientGreeting('Hi Vlad, nice to meet you', { fullName: 'Vlad Petrov' })).toEqual({
      ok: true,
      reason: 'ok',
      salutation: 'Hi Vlad',
    })
    expect(validateRecipientGreeting('Hello Vlad Petrov, nice to meet you', { fullName: 'Vlad Petrov' }).ok).toBe(true)
  })

  it('fails when the greeting names someone else', () => {
    expect(validateRecipientGreeting('Hi Dawood, nice to meet you', { fullName: 'Vlad Petrov' })).toEqual({
      ok: false,
      reason: 'wrong_recipient_name',
      salutation: 'Hi Vlad',
    })
  })

  it('accepts a non-name addressee and omits the salutation when unknown', () => {
    expect(validateRecipientGreeting('Hi team, thanks', { fullName: 'Vlad Petrov' }).reason).toBe('non_name_addressee')
    expect(validateRecipientGreeting('Hi Dawood, thanks', { fullName: null })).toEqual({
      ok: true,
      reason: 'recipient_name_unknown',
      salutation: null,
    })
    expect(validateRecipientGreeting('No greeting here', { fullName: 'Vlad Petrov' }).reason).toBe('no_salutation')
  })
})

describe('identity contract', () => {
  it('resolves the recipient from recipient fields only', () => {
    expect(
      resolveRecipientIdentity({
        contactName: 'Vlad Petrov',
        company: 'Acme',
        contactTitle: 'CTO',
      }),
    ).toEqual({ fullName: 'Vlad Petrov', preferredFirst: 'Vlad', company: 'Acme', role: 'CTO' })
  })

  it('prefers the extracted recipient name and ignores sender fields', () => {
    const input = {
      extractedName: 'Erika Schmidt',
      contactName: 'Old Name',
      senderName: 'Dawood',
      senderProfileId: 'profile-dawood',
    }
    const recipient = resolveRecipientIdentity(input)
    expect(recipient.fullName).toBe('Erika Schmidt')
    expect(recipient.preferredFirst).toBe('Erika')
  })

  it('resolves the sending identity with its account scope', () => {
    expect(
      resolveSendingIdentity({
        profileId: 'profile-1',
        displayName: 'Dawood',
        bdRepId: 'rep-1',
        organizationId: 'org-1',
        platform: 'linkedin',
      }),
    ).toEqual({
      profileId: 'profile-1',
      displayName: 'Dawood',
      bdRepId: 'rep-1',
      account: 'org-1',
      platform: 'linkedin',
    })
  })
})

describe('title extraction', () => {
  it('reads the current Experience entry when the header has no role', () => {
    expect(extractTitle(['Experience', 'Acme Corp', 'Staff Engineer', '2021 - Present'])).toBe('Staff Engineer')
    expect(
      extractTitle(['Erika Schmidt', 'Berlin, Germany', 'About', 'Building.', 'Experience', 'Acme Corp', 'Founder & CEO', '2020 - Present']),
    ).toBe('Founder & CEO')
  })

  it('keeps the header role ahead of Experience', () => {
    expect(extractTitle(['Erika Schmidt', 'CTO at Acme', 'Experience', 'Founder', '2019 - Present'])).toBe('CTO at Acme')
  })

  it('does not treat an older Experience role as current', () => {
    expect(
      extractTitle(['Experience', 'Acme Corp', 'Senior Engineer', '2020 - Present', 'Old Co', 'CEO', '2015 - 2019']),
    ).toBe('Senior Engineer')
  })

  it('splits an em-dash name line into name and role', () => {
    const canonical = buildMinimalV2Canonical('Erika Schmidt — Founder & CEO\nBerlin, Germany\nAbout\nRecruiting.')
    expect(canonical.intelligence.person.fullName).toBe('Erika Schmidt')
    expect(canonical.intelligence.person.title).toBe('Founder & CEO')
  })

  it('falls back to the Experience block and the source-fact title', () => {
    const raw = [
      'Erika Schmidt',
      'Berlin, Germany',
      'About',
      'Building tools.',
      'Experience',
      'Acme Corp',
      'Founder & CEO',
      '2020 - Present',
    ].join('\n')
    expect(buildMinimalV2Canonical(raw).intelligence.person.title).toBe('Founder & CEO')
    expect(buildMinimalV2Canonical(raw, readSourceFacts(raw)).intelligence.person.title).toBe('Founder & CEO')
  })

  it('keeps the name, headline and location together as identity', () => {
    const { identity, body } = splitIdentityAndBody([
      'Erika Schmidt — Founder & CEO',
      'Berlin, Germany',
      'About',
      'Recruiting.',
    ])
    expect(identity).toContain('Erika Schmidt — Founder & CEO')
    expect(identity).toContain('Berlin, Germany')
    expect(body).toEqual(['Recruiting.'])
  })
})

describe('style card greeting hygiene', () => {
  it('injects a bare greeting word', () => {
    const block = injectStyleCard(CARD)
    expect(block).toContain('Greeting: Hi\n')
    expect(block).not.toContain('Hi Dawood')
  })

  it('normalizes the deterministic quiz card', () => {
    expect(styleCardFromQuiz({ ...DEFAULT_QUIZ, greeting: 'Hi Dawood' }).greeting).toBe('Hi')
  })

  it('rejects a name smuggled into a greeting or sign-off', () => {
    const seed = styleCardFromQuiz(DEFAULT_QUIZ)
    const result = normalizeCard({ ...seed, greeting: 'Hi Dawood', sign_off: 'Best, Dawood' }, seed, 'quiz')
    expect(result.card.greeting).toBe('Hi')
    expect(result.card.sign_off).toBe('Best')
  })

  it('leaves a bare valid sign-off intact', () => {
    const seed = styleCardFromQuiz(DEFAULT_QUIZ)
    const result = normalizeCard({ ...seed, sign_off: 'Best Regards' }, seed, 'quiz')
    expect(result.card.sign_off).toBe('Best Regards')
  })
})

describe('org-scoped cache keys', () => {
  it('genome cache key includes orgId', () => {
    const base = { sourceMaterial: 'material', topic: 'topic', profile: null, memories: [] as [] }
    expect(genomeCacheKey({ ...base, orgId: 'org-a' })).not.toBe(genomeCacheKey({ ...base, orgId: 'org-b' }))
    expect(genomeCacheKey({ ...base, orgId: 'org-a' })).toBe(genomeCacheKey({ ...base, orgId: 'org-a' }))
  })

  it('runtime cache key includes organizationId', () => {
    const base = { task: 'FAST_STRUCTURED' as const, system: 'system', user: 'user' }
    expect(cacheKey({ ...base, organizationId: 'org-a' })).not.toBe(cacheKey({ ...base, organizationId: 'org-b' }))
    expect(cacheKey({ ...base, organizationId: 'org-a' })).toBe(cacheKey({ ...base, organizationId: 'org-a' }))
  })
})
