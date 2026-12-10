/**
 * V14.2 — identity closure.
 *
 * Pins the remaining identity gaps closed on the composer path:
 *  - the canonical ContactDecision gate (a decline/deferral/opt-out can no
 *    longer be drafted past without a human-selected decline strategy), and
 *    an opt-out is never overridable;
 *  - the stored-recipient audit exposed to the conversation view (company,
 *    email, handle, headline, sender-name), with valid shared/compound names
 *    and non-Latin names preserved;
 *  - a cached draft is re-validated after an identity correction, and applying
 *    a correction invalidates it.
 *
 * No live model calls: the runtime is mocked, and a blocked composer must not
 * reach the model at all.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { generateMock } = vi.hoisted(() => ({ generateMock: vi.fn() }))

vi.mock('@/lib/ai/runtime', () => ({ generate: generateMock }))

import {
  ComposerContactBlockedError,
  composeMessage,
  type ComposeContext,
} from '@/lib/conversation/composer'
import { emptyMemory, type ConversationTurn } from '@/lib/conversation/types'
import { loadConversation, saveDraft } from '@/lib/conversation/service'
import { invalidateIdentityCaches } from '@/lib/identity/correction'
import { classifyContactName } from '@/lib/identity/audit'
import {
  correctRecipientGreeting,
  recipientFirstName,
  validateRecipientGreeting,
} from '@/lib/identity/greeting'
import { buildMockStore } from '@/lib/store/mock-store'
import type { LeadDetail } from '@/lib/store/types'
import { sendPreparedEmail } from '@/lib/email/service'
import type { DbClient } from '@/lib/db/types'

const rep = {
  id: 'rep-audit',
  name: 'Audit Rep',
  role: 'admin' as const,
  organizationId: 'org-demo',
  createdAt: '2026-01-01T00:00:00.000Z',
  timezone: 'UTC',
}

function makeLead(contactName: string): LeadDetail {
  return {
    id: 'lead-1',
    contactName,
    contactTitle: 'CTO',
    company: 'Northwind Cloud',
    canonicalIntelligence: null,
    commercialState: { objective: 'service_opportunity', lastAngle: 'question' },
    tags: [],
    messages: [],
  } as unknown as LeadDetail
}

function turn(role: 'me' | 'client', text: string): ConversationTurn {
  return { id: `${role}-${text}`, role, kind: role === 'client' ? 'reply' : 'dm', text, at: null }
}

function makeCtx(lead: LeadDetail, thread: ConversationTurn[] = []): ComposeContext {
  return {
    lead,
    thread,
    memory: emptyMemory(),
    profile: null,
    styleCard: {
      contractions: 'sometimes',
      formality: 3,
      sentence_length: 'short',
      punctuation: 'relaxed',
      openers: 'statement',
      emoji_use: 'none',
      greeting: 'Hi',
      sign_off: '',
      never_words: [],
      preferred_words: [],
      summary: 'Direct, specific, no corporate speak.',
    },
    proof: [],
    edits: [],
  }
}

function mockReply(message: string) {
  generateMock.mockResolvedValue({
    data: { message, goal: 'Close politely', answers: [], nextStep: '', why: 'Respect the client.' },
    trace: { model: 'mock-model' },
  })
}

beforeEach(() => {
  generateMock.mockReset()
})

describe('composer canonical ContactDecision gate', () => {
  it('blocks a decline when no decline-handling strategy is selected', async () => {
    const ctx = makeCtx(makeLead('Pieter Vanden'), [turn('client', 'Not interested.')])
    await expect(composeMessage(ctx, { intent: 'reply' })).rejects.toBeInstanceOf(ComposerContactBlockedError)
    expect(generateMock).not.toHaveBeenCalled()
  })

  it('allows exactly one human-handled reply to a decline', async () => {
    mockReply('Hi Pieter, thanks for letting me know. Wishing you the best.')
    const ctx = makeCtx(makeLead('Pieter Vanden'), [turn('client', 'Not interested.')])
    const result = await composeMessage(ctx, { intent: 'reply', strategy: 'respectful_ack' })
    expect(result.text).toContain('Pieter')
    expect(generateMock).toHaveBeenCalledTimes(1)
  })

  it('never lets a strategy override an opt-out', async () => {
    const ctx = makeCtx(makeLead('Pieter Vanden'), [turn('client', 'Please stop messaging me.')])
    await expect(
      composeMessage(ctx, { intent: 'reply', strategy: 'respectful_ack' }),
    ).rejects.toBeInstanceOf(ComposerContactBlockedError)
    expect(generateMock).not.toHaveBeenCalled()
  })

  it('blocks a deferral without a strategy and allows the future-relationship reply', async () => {
    const declined = makeCtx(makeLead('Pieter Vanden'), [turn('client', 'Not right now, maybe next quarter.')])
    await expect(composeMessage(declined, { intent: 'reply' })).rejects.toBeInstanceOf(ComposerContactBlockedError)

    mockReply('Hi Pieter, thanks for the note. I will leave the door open for later.')
    const handled = makeCtx(makeLead('Pieter Vanden'), [turn('client', 'Not right now, maybe next quarter.')])
    const result = await composeMessage(handled, { intent: 'reply', strategy: 'future_relationship' })
    expect(result.text).toContain('Pieter')
  })

  it('allows a human-reopened lead to be drafted again', async () => {
    mockReply('Hi Pieter, thanks for the update. Worth swapping notes on the migration?')
    const lead = {
      ...makeLead('Pieter Vanden'),
      commercialState: {
        reopen: {
          objective: 'technical_exchange',
          evidence: ['The client reopened the conversation.'],
          ownerRepId: 'rep-audit',
          nextAction: 'Draft a note.',
          reopenedAt: '2026-01-01T00:00:00.000Z',
        },
      },
    } as LeadDetail
    const ctx = makeCtx(lead, [turn('client', 'Not interested.')])
    const result = await composeMessage(ctx, { intent: 'reply' })
    expect(result.text).toContain('Pieter')
  })

  it('leaves a normal question thread draftable', async () => {
    mockReply('Hi Pieter, the migration usually takes six to eight weeks. What does it need to connect to?')
    const ctx = makeCtx(makeLead('Pieter Vanden'), [turn('client', 'How long would a migration like this take?')])
    const result = await composeMessage(ctx, { intent: 'reply' })
    expect(result.text).toContain('Pieter')
  })
})

describe('stored recipient identity audit', () => {
  async function newLead(store: ReturnType<typeof buildMockStore>, contactName: string) {
    const created = await store.createLead({
      company: 'Northwind Cloud',
      contactName,
      contactTitle: 'CTO',
      signalEvidence: 'Looking for an external agency.',
      tags: [],
      allowPotentialDuplicate: true,
    } as Parameters<typeof store.createLead>[0])
    const lead = (created as { lead?: { id: string } }).lead ?? (created as unknown as { id: string })
    return lead.id as string
  }

  it('flags a stored contact name that is the sending profile’s own name', async () => {
    const store = buildMockStore({ rep, mode: 'demo' })
    const id = await newLead(store, 'Hassan, LinkedIn')
    await store.updateLeadSenderProfile(id, 'profile-hassan-linkedin')
    const loaded = await loadConversation(store, id)
    expect(loaded!.view.contactIdentity).toMatchObject({
      kind: 'sender-name',
      preferredFirst: null,
    })
    expect(loaded!.view.contactIdentity!.reasons).toContain('matches_sender_name')
  })

  it('flags company, email, handle and headline shapes', () => {
    expect(classifyContactName('Northwind Cloud', { company: 'Northwind Cloud' }).kind).toBe('company')
    expect(classifyContactName('Acme Recruit LLC').kind).toBe('company')
    expect(classifyContactName('person@example.com').kind).toBe('email')
    expect(classifyContactName('@person_handle').kind).toBe('handle')
    expect(classifyContactName('Building the future of AI | CEO at Acme').kind).toBe('headline')
  })

  it('preserves a valid shared first name and a compound recipient name', () => {
    expect(classifyContactName('Dawood Raza', { senderName: 'Dawood Malik' }).kind).toBe('person')
    expect(recipientFirstName('Jean-Luc Picard')).toBe('Jean-Luc')
    expect(validateRecipientGreeting('Hi Dawood, thanks for the reply', { fullName: 'Dawood Raza' }).ok).toBe(true)
    expect(validateRecipientGreeting('Hi Jean-Luc, enjoyed your note', { fullName: 'Jean-Luc Picard' }).ok).toBe(true)
  })

  it('treats a non-Latin recipient conservatively: ambiguous, no salutation, send still allowed', async () => {
    const store = buildMockStore({ rep, mode: 'demo' })
    const id = await newLead(store, 'محمد')
    const loaded = await loadConversation(store, id)
    expect(loaded!.view.contactIdentity).toMatchObject({ kind: 'ambiguous', preferredFirst: null })
    const validation = validateRecipientGreeting('Hi Dawood, hope this helps', { fullName: 'محمد' })
    expect(validation.ok).toBe(true)
    expect(validation.reason).toBe('recipient_name_unknown')
    expect(validation.salutation).toBeNull()
  })
})

describe('cached draft re-validation after an identity correction', () => {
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

  it('re-validates a stale cached draft against the corrected recipient', async () => {
    const store = buildMockStore({ rep, mode: 'demo' })
    const id = await newLead(store, 'Pieter Vanden')
    await saveDraft(store, id, 'Hi Dawood, hope this helps', 'dm')
    await store.updateLeadIdentity(id, { contactName: 'Sara Ahmed' })

    const loaded = await loadConversation(store, id)
    expect(loaded!.view.draftIdentity).toEqual({
      ok: false,
      reason: 'wrong_recipient_name',
      salutation: 'Hi Sara',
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
})

describe('email send recipient-identity boundary', () => {
  function fakeClient(rows: {
    emails?: Array<Record<string, unknown>>
    drafts?: Array<Record<string, unknown>>
    assignments?: Array<Record<string, unknown>>
  }): DbClient {
    const query = (data: Array<Record<string, unknown>>) => {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => ({ data: data[0] ?? null, error: null }),
        then: (resolve: (value: { data: Array<Record<string, unknown>>; error: null }) => unknown, reject: (reason?: unknown) => unknown) =>
          Promise.resolve({ data, error: null }).then(resolve, reject),
      }
      return builder
    }
    return {
      from: (table: string) => query(
        table === 'email_messages'
          ? rows.emails ?? []
          : table === 'prepared_email_drafts'
            ? rows.drafts ?? []
            : table === 'identity_assignments'
              ? rows.assignments ?? []
              : [],
      ),
    } as unknown as DbClient
  }

  function emailStore(lead: Record<string, unknown>) {
    return { getLead: async () => lead } as unknown as Parameters<typeof sendPreparedEmail>[0]['store']
  }

  it('rejects an edited body whose greeting names someone other than the recipient', async () => {
    const lead = { id: 'lead-1', contactName: 'Sarah Chen', company: 'Acme Health', status: 'new' }
    const client = fakeClient({
      drafts: [{
        id: 'draft-1',
        lead_id: 'lead-1',
        revenue_identity_id: 'ri-1',
        contact_point_id: 'cp-1',
        contact_email: 'sarah@acmehealth.com',
        subject: 'Quick note',
        body: 'Hi Sarah, open to a quick exchange?',
        claim_safety: { safe: true },
        strategy: { allowedEvidence: [], thingsNotToClaim: [] },
      }],
      assignments: [{ revenue_identity_id: 'ri-1' }],
    })

    await expect(sendPreparedEmail({
      client,
      store: emailStore(lead),
      orgId: 'org-1',
      repId: 'rep-1',
      leadId: 'lead-1',
      draftId: 'draft-1',
      idempotencyKey: 'idem-1',
      body: 'Hi Dawood, hope this helps',
    })).rejects.toThrow(/Recipient identity check failed/)
  })

  it('accepts a body that greets the recipient', async () => {
    const lead = { id: 'lead-1', contactName: 'Sarah Chen', company: 'Acme Health', status: 'new' }
    const client = fakeClient({
      drafts: [{
        id: 'draft-1',
        lead_id: 'lead-1',
        revenue_identity_id: 'ri-1',
        contact_point_id: 'cp-1',
        contact_email: 'sarah@acmehealth.com',
        subject: 'Quick note',
        body: 'Hi Sarah, open to a quick exchange?',
        claim_safety: { safe: true },
        strategy: { allowedEvidence: [], thingsNotToClaim: [] },
      }],
      assignments: [{ revenue_identity_id: 'ri-1' }],
    })

    const error = await sendPreparedEmail({
      client,
      store: emailStore(lead),
      orgId: 'org-1',
      repId: 'rep-1',
      leadId: 'lead-1',
      draftId: 'draft-1',
      idempotencyKey: 'idem-2',
      body: 'Hi Sarah, open to a quick exchange?',
    }).catch((e: Error) => e)
    expect(error.message).not.toMatch(/Recipient identity check failed/)
  })
})

describe('legitimate salutations are preserved', () => {
  it('keeps a correct recipient greeting and an addressee greeting', () => {
    expect(correctRecipientGreeting('Hi Pieter, nice to meet you', { fullName: 'Pieter Vanden' })).toMatchObject({
      text: 'Hi Pieter, nice to meet you',
      action: 'ok',
    })
    expect(correctRecipientGreeting('Hey team, thanks for the note', { fullName: 'Pieter' }).action).toBe('ok')
  })

  it('never rewrites a recipient name elsewhere in the body', () => {
    expect(
      correctRecipientGreeting("Hi Dawood, I enjoyed Pieter's post on multi-region clusters", { fullName: 'Pieter' }).text,
    ).toBe("Hi Pieter, I enjoyed Pieter's post on multi-region clusters")
  })
})
