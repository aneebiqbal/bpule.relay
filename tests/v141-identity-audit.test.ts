/**
 * V14.1 — identity audit.
 *
 * Stored `leads.contact_name` is often not a person. These tests pin the
 * deterministic classifier (company/email/handle/headline/sender), the
 * non-Latin safety rule (never transliterate, omit the salutation), the
 * correction proposal, and the cached-draft `draftIdentity` input the lead
 * workspace consumes.
 */
import { describe, expect, it } from 'vitest'
import { classifyContactName } from '@/lib/identity/audit'
import { detectIdentityCorrection, invalidateIdentityCaches } from '@/lib/identity/correction'
import { buildMockStore } from '@/lib/store/mock-store'
import { loadConversation, saveDraft } from '@/lib/conversation/service'

const rep = {
  id: 'rep-audit',
  name: 'Audit Rep',
  role: 'admin' as const,
  organizationId: 'org-demo',
  createdAt: '2026-01-01T00:00:00.000Z',
  timezone: 'UTC',
}

describe('classifyContactName', () => {
  it('flags companies, including one that matches the stored company', () => {
    expect(classifyContactName('Acme Recruit LLC').kind).toBe('company')
    expect(classifyContactName('Acme Profits').kind).toBe('company')
    expect(classifyContactName('Acmeasets', { company: 'Acmeasets' }).kind).toBe('company')
    expect(classifyContactName('Acme University').kind).toBe('company')
  })

  it('flags emails and handles with prefixes or suffixes', () => {
    expect(classifyContactName('person@example.com').kind).toBe('email')
    expect(classifyContactName('Email: person@example.com').kind).toBe('email')
    expect(classifyContactName('person@gmail.com… more').kind).toBe('email')
    expect(classifyContactName('Telegram: @person_handle').kind).toBe('handle')
    expect(classifyContactName('t.me/person_handle').kind).toBe('handle')
  })

  it('flags scraped headlines, separators and locations', () => {
    expect(classifyContactName('Building the future of AI | CEO at Acme').kind).toBe('headline')
    expect(classifyContactName('TO KILL THESE NEO LIBERAL MODELS- read the companies').kind).toBe('headline')
    expect(classifyContactName('Jane Doe  - AcmeSoftware').kind).toBe('headline')
    expect(classifyContactName('Greater Springfield Metropolitan Area').kind).toBe('headline')
  })

  it('flags a stored contact name that is the sender\'s own name', () => {
    const audit = classifyContactName('Dawood Raza', { senderName: 'Dawood Raza' })
    expect(audit.kind).toBe('sender-name')
    expect(audit.reasons).toContain('matches_sender_name')
  })

  it('resolves a person and keeps a short all-caps name usable', () => {
    const person = classifyContactName('Pieter Vanden')
    expect(person.kind).toBe('person')
    expect(person.preferredFirst).toBe('Pieter')
    expect(person.confidence).toBeGreaterThan(0.5)
    expect(classifyContactName('DIEGO EXAMPLE').kind).toBe('person')
  })

  it('never transliterates non-Latin names — ambiguous, no salutation', () => {
    for (const name of ['محمد', 'Иван Петров', '山田太郎']) {
      const audit = classifyContactName(name)
      expect(audit.kind).toBe('ambiguous')
      expect(audit.preferredFirst).toBeNull()
      expect(audit.reasons).toContain('non_latin_script')
    }
  })

  it('treats unknown shapes as ambiguous without a salutation', () => {
    expect(classifyContactName('').kind).toBe('ambiguous')
    expect(classifyContactName(null).kind).toBe('ambiguous')
    expect(classifyContactName('J. Smith').preferredFirst).toBeNull()
  })
})

describe('detectIdentityCorrection', () => {
  const lead = { company: 'Acme Ventures', contactName: 'Omar G.', contactTitle: 'Business Advisor' }

  it('proposes a company denial for human review, never auto-applied', () => {
    const proposal = detectIdentityCorrection('because Acme Ventures is not my startup', lead)
    expect(proposal).not.toBeNull()
    expect(proposal).toMatchObject({
      field: 'company',
      action: 'review',
      current: 'Acme Ventures',
      proposed: null,
      appliable: false,
    })
    expect(proposal!.evidence.phrase).toBe('Acme Ventures is not my startup')
    expect(proposal!.invalidate).toEqual(['research', 'score', 'brief', 'draft'])
  })

  it('proposes an appliable name correction', () => {
    const proposal = detectIdentityCorrection('my name is Sara Ahmed', lead)
    expect(proposal).toMatchObject({
      field: 'contactName',
      action: 'replace',
      proposed: 'Sara Ahmed',
      appliable: true,
    })
  })

  it('refuses a non-Latin replacement instead of guessing', () => {
    const proposal = detectIdentityCorrection('my name is محمد', lead)
    expect(proposal).toMatchObject({ field: 'contactName', proposed: 'محمد', appliable: false })
    expect(proposal!.reasons).toContain('proposed_ambiguous')
  })

  it('proposes clearing a denied role', () => {
    const proposal = detectIdentityCorrection("I'm not the founder", lead)
    expect(proposal).toMatchObject({ field: 'contactTitle', action: 'clear', appliable: true })
  })

  it('ignores ordinary replies', () => {
    expect(detectIdentityCorrection('Thanks, sounds good.', lead)).toBeNull()
    expect(detectIdentityCorrection('Acme Ventures is a great company.', lead)).toBeNull()
  })
})

describe('cached-draft identity warning input', () => {
  async function newLead(store: ReturnType<typeof buildMockStore>, contactName: string) {
    const created = await store.createLead({
      company: 'Northwind',
      contactName,
      contactTitle: 'CTO',
      signalEvidence: 'Looking for an external agency.',
      tags: [],
      allowPotentialDuplicate: true,
    } as Parameters<typeof store.createLead>[0])
    const lead = (created as { lead?: { id: string } }).lead ?? (created as unknown as { id: string })
    return lead.id as string
  }

  it('flags a cached draft that greets someone other than the recipient', async () => {
    const store = buildMockStore({ rep, mode: 'demo' })
    const id = await newLead(store, 'Pieter Vanden')
    await saveDraft(store, id, 'Hi Dawood, hope this helps', 'dm')
    const loaded = await loadConversation(store, id)
    expect(loaded!.view.draftIdentity).toEqual({
      ok: false,
      reason: 'wrong_recipient_name',
      salutation: 'Hi Pieter',
    })
  })

  it('accepts a cached draft that greets the recipient', async () => {
    const store = buildMockStore({ rep, mode: 'demo' })
    const id = await newLead(store, 'Pieter Vanden')
    await saveDraft(store, id, 'Hi Pieter, hope this helps', 'dm')
    const loaded = await loadConversation(store, id)
    expect(loaded!.view.draftIdentity).toEqual({ ok: true, reason: 'ok', salutation: 'Hi Pieter' })
  })

  it('omits the salutation for a non-Latin recipient instead of guessing', async () => {
    const store = buildMockStore({ rep, mode: 'demo' })
    const id = await newLead(store, 'محمد')
    await saveDraft(store, id, 'Hi Dawood, hope this helps', 'dm')
    const loaded = await loadConversation(store, id)
    expect(loaded!.view.draftIdentity).toEqual({
      ok: true,
      reason: 'recipient_name_unknown',
      salutation: null,
    })
  })

  it('invalidates the cached draft and memory when a correction is applied', async () => {
    const store = buildMockStore({ rep, mode: 'demo' })
    const id = await newLead(store, 'Omar G.')
    await saveDraft(store, id, 'Hi Omar, hope this helps', 'dm')
    await invalidateIdentityCaches(store, id)
    const state = await store.getConversationState(id)
    expect(state?.composerDraft).toBeNull()
    expect(state?.memory).toBeNull()
  })

  it('clears derived research and score when the identity changes', async () => {
    const store = buildMockStore({ rep, mode: 'demo' })
    const created = await store.createLead({
      company: 'Northwind',
      contactName: 'Omar G.',
      contactTitle: 'CTO',
      signalEvidence: 'Looking for an external agency.',
      tags: [],
      allowPotentialDuplicate: true,
      canonicalScore: 82,
      canonicalIntelligence: { qualification: 'STRONG' },
      intelligenceInputHash: 'hash-1',
    } as Parameters<typeof store.createLead>[0])
    const lead = (created as { lead?: { id: string } }).lead ?? (created as unknown as { id: string })
    const id = lead.id as string
    await store.updateLeadIdentity(id, { contactName: 'Sara Ahmed' })
    const updated = await store.getLead(id)
    expect(updated?.contactName).toBe('Sara Ahmed')
    expect(updated?.canonicalScore).toBeNull()
    expect(updated?.canonicalIntelligence).toBeNull()
    expect(updated?.intelligenceInputHash).toBeNull()
  })
})
