/**
 * V10.2-3 — conversation UX gating.
 *
 * The owner was trapped behind warnings with no way forward ("needs rescoring",
 * "thread identity not verified"). These tests pin the pure policy that makes
 * every warning actionable, keeps unverified inbound turns out of the AI
 * context, preserves suppression/opt-out, and stops declines/referrals from
 * becoming outreach — plus structural checks that the workspace actually
 * renders those controls.
 *
 * Synthetic fixtures only — no production rows, no PII.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LeadDetail } from '@/lib/store/types'
import type { Message } from '@/lib/domain/types'
import { SCORING_VERSION } from '@/lib/intelligence-v3/versions'
import {
  contactPermission,
  excludedContextNote,
  partitionTrustedMessages,
  replyDraftDecision,
  resolveGenerationBlocks,
} from '@/components/leads/draft-gating'

const ROOT = process.cwd()
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const NOW = '2026-12-08T12:00:00.000Z'

function lead(over: Record<string, unknown> = {}): LeadDetail {
  return {
    id: 'lead-1',
    organizationId: 'org-1',
    ownerRepId: null,
    company: 'Acme Inc',
    companyKey: 'acmeinc',
    contactName: 'Jo',
    contactTitle: 'CTO',
    titleRaw: null,
    locationRaw: null,
    url: null,
    rawInput: 'Hiring a platform team',
    roleCategory: null,
    marketRegion: null,
    extractionConfidence: null,
    extractionProfile: null,
    signalType: 7,
    signalEvidence: 'Building an AI platform',
    verbatimQuote: null,
    score: 70,
    verdict: 'send',
    status: 'new',
    playId: null,
    tags: ['ai'],
    direction: 'outbound',
    source: 'linkedin',
    inboundMessage: null,
    inboundRaw: null,
    senderProfileId: 'profile-1',
    revenueIdentityId: null,
    canonicalScore: 72,
    scoreVersion: SCORING_VERSION,
    scoredAt: NOW,
    canonicalIntelligence: { qualification: 'STRONG' },
    isTest: true,
    connectionAcceptedAt: null,
    createdAt: NOW,
    messages: [],
    outcomes: [],
    followupCount: 0,
    ...over,
  } as LeadDetail
}

function msg(over: Partial<Message> = {}): Message {
  return {
    id: 'm1',
    organizationId: 'org-1',
    leadId: 'lead-1',
    repId: null,
    type: 'reply',
    draftText: null,
    sentText: 'Thanks, interested',
    sentAt: NOW,
    modelUsed: null,
    direction: 'inbound',
    threadStatus: 'VERIFIED',
    createdAt: NOW,
    ...over,
  }
}

const kinds = (input: Parameters<typeof resolveGenerationBlocks>[0]) =>
  resolveGenerationBlocks(input).blocks.map((b) => b.kind)

// ─── EVERY WARNING MAPS TO AN ACTION ─────────────────────────────────────────

describe('V10.2-3 warning → action', () => {
  it('V1023_STALE: a stale score offers Rescore and shows the stored version', () => {
    const gate = resolveGenerationBlocks({ lead: lead({ scoreVersion: 'relay_decision_v1.0.0' }) })
    const stale = gate.blocks.find((b) => b.kind === 'stale_score')
    expect(stale).toBeDefined()
    expect(stale!.reason).toContain('relay_decision_v1.0.0')
    expect(stale!.action).toMatchObject({ kind: 'rescore', label: 'Rescore' })
    expect(gate.hardBlocked).toBe(false)
  })

  it('V1023_RESEARCH: missing research offers a concrete refresh action', () => {
    const gate = resolveGenerationBlocks({
      lead: lead({
        verdict: 'research_more',
        signalEvidence: '',
        rawInput: '',
        tags: [],
        canonicalIntelligence: null,
      }),
    })
    const research = gate.blocks.find((b) => b.kind === 'research_missing')
    expect(research).toBeDefined()
    expect(research!.action?.kind).toBe('research')
    expect(research!.reason.length).toBeGreaterThan(0)
  })

  it('V1023_IDENTITY: unresolved identity links to the sender review panel', () => {
    const gate = resolveGenerationBlocks({
      lead: lead({ messages: [msg({ threadStatus: 'UNVERIFIED' })] }),
    })
    const identity = gate.blocks.find((b) => b.kind === 'identity_unresolved')
    expect(identity).toBeDefined()
    expect(identity!.action?.kind).toBe('review_identity')
    expect(identity!.action?.href).toContain('tab=conversation')
    // Agent 2 can point the action at its own panel.
    const custom = resolveGenerationBlocks({
      lead: lead({ messages: [msg({ threadStatus: 'UNVERIFIED' })] }),
      senderReviewHref: '/leads/lead-1?tab=sender-review',
    })
    expect(custom.blocks.find((b) => b.kind === 'identity_unresolved')!.action?.href).toBe('/leads/lead-1?tab=sender-review')
  })

  it('V1023_IDENTITY_FIRST: an inbound-first opening has no sender record either', () => {
    const gate = resolveGenerationBlocks({
      lead: lead({ direction: 'inbound', inboundMessage: 'Saw your post about AI' }),
    })
    expect(kinds({ lead: lead({ direction: 'inbound', inboundMessage: 'Saw your post about AI' }) })).toContain('identity_unresolved')
    expect(gate.blocks.find((b) => b.kind === 'identity_unresolved')!.reason).toContain('1 inbound message')
  })

  it('V1023_PERMISSION: suppression is a hard block with the exact reason and no button', () => {
    const gate = resolveGenerationBlocks({ lead: lead({ status: 'dead', suppressed: true }) })
    const permission = gate.blocks.find((b) => b.kind === 'permission_sending')
    expect(permission).toBeDefined()
    expect(permission!.tone).toBe('danger')
    expect(permission!.action).toBeNull()
    expect(permission!.reason).toContain('suppression')
    expect(gate.hardBlocked).toBe(true)
  })

  it('V1023_CONTRACT: the scoring agent generationBlock wins on wording', () => {
    const gate = resolveGenerationBlocks({
      lead: lead(),
      scoringBlocks: [{ kind: 'stale_score', reason: 'scoring agent says this is stale' }],
    })
    expect(gate.blocks.find((b) => b.kind === 'stale_score')!.reason).toBe('scoring agent says this is stale')
  })

  it('V1023_NO_DEAD_END: no resolved warning lacks an action or an explicit why', () => {
    const cases = [
      lead(),
      lead({ scoreVersion: 'old' }),
      lead({ verdict: 'research_more', signalEvidence: '', rawInput: '', tags: [], canonicalIntelligence: null }),
      lead({ messages: [msg({ threadStatus: 'UNVERIFIED' })] }),
      lead({ messages: [msg({ threadStatus: 'DISMISSED' })] }),
      lead({ status: 'dead' }),
      lead({ suppressed: true }),
      lead({ status: 'no', messages: [msg({ sentText: 'Please stop messaging me' })] }),
    ]
    for (const l of cases) {
      for (const block of resolveGenerationBlocks({ lead: l }).blocks) {
        const actionable = block.action !== null
        const explained = block.reason.trim().length > 0
        expect(actionable || explained, `${block.kind} must be actionable`).toBe(true)
        if (block.kind === 'permission_sending') expect(block.tone).toBe('danger')
      }
    }
  })
})

// ─── TRUSTED AI CONTEXT ──────────────────────────────────────────────────────

describe('V10.2-3 trusted AI context', () => {
  it('V1023_EXCLUDE: unverified and dismissed inbound turns never reach generation', () => {
    const ctx = partitionTrustedMessages([
      msg({ id: 'a', direction: 'outbound', threadStatus: null, sentText: 'our note' }),
      msg({ id: 'b', threadStatus: 'VERIFIED', sentText: 'their verified reply' }),
      msg({ id: 'c', threadStatus: 'UNVERIFIED', sentText: 'their unverified reply' }),
      msg({ id: 'd', threadStatus: 'DISMISSED', sentText: 'dismissed thread' }),
    ])
    expect(ctx.trusted.map((m) => m.id)).toEqual(['a', 'b'])
    expect(ctx.excluded.map((e) => e.message.id)).toEqual(['c', 'd'])
    expect(ctx.excluded[0].reason).toContain('No verified sender')
    expect(ctx.excluded[1].reason).toContain('dismissed')
    expect(ctx.inboundFirstExcluded).toBe(false)
  })

  it('V1023_EXCLUDE_FIRST: an inbound-first opening has no sender record either', () => {
    const ctx = partitionTrustedMessages([], { inboundFirst: 'I found you via a post' })
    expect(ctx.excluded).toEqual([])
    expect(ctx.inboundFirstExcluded).toBe(true)
    expect(excludedContextNote(1)).toBe('1 inbound message excluded from AI context: no verified sender.')
    expect(excludedContextNote(2)).toBe('2 inbound messages excluded from AI context: no verified sender.')
    expect(excludedContextNote(0)).toBe('')
  })

  it('V1023_REPLY_UNTRUSTED: an unverified latest turn cannot drive a reply', () => {
    const decision = replyDraftDecision(lead({ messages: [msg({ threadStatus: 'UNVERIFIED' })] }))
    expect(decision.draftable).toBe(false)
    expect(decision.untrusted).toBe(true)
    expect(decision.reason).toContain('no verified sender')
  })
})

// ─── SUPPRESSION / OPT-OUT ───────────────────────────────────────────────────

describe('V10.2-3 contact permission', () => {
  it('V1023_SUPPRESSED: an active suppression row blocks contact outright', () => {
    const permission = contactPermission(lead({ suppressed: true }))
    expect(permission.allowed).toBe(false)
    expect(permission.reason).toContain('suppression')
  })

  it('V1023_OPT_OUT: an explicit opt-out in the thread blocks contact', () => {
    const permission = contactPermission(
      lead({ messages: [msg({ sentText: 'Please stop messaging me' })] }),
    )
    expect(permission.allowed).toBe(false)
    expect(permission.reason).toContain('stop messaging')
  })

  it('V1023_ALLOWED: a normal lead stays contactable', () => {
    expect(contactPermission(lead()).allowed).toBe(true)
    expect(contactPermission(lead({ status: 'replied' })).allowed).toBe(true)
  })
})

// ─── REPLY HANDLING ──────────────────────────────────────────────────────────

describe('V10.2-3 reply handling', () => {
  it('V1023_DECLINE: an acknowledged decline is not turned into outreach', () => {
    const decision = replyDraftDecision(lead({ messages: [msg({ sentText: 'Not interested, thanks.' })] }))
    expect(decision.draftable).toBe(false)
    expect(decision.reason).toContain('declined')
  })

  it('V1023_REFERRAL: a referral is not turned into outreach', () => {
    const decision = replyDraftDecision(lead({ messages: [msg({ sentText: 'Wrong person — talk to Jane in platform.' })] }))
    expect(decision.draftable).toBe(false)
    expect(decision.reason).toContain('referral')
  })

  it('V1023_OBJECTION: an objection stays draftable', () => {
    const decision = replyDraftDecision(lead({ messages: [msg({ sentText: 'What does it cost for a team our size?' })] }))
    expect(decision.draftable).toBe(true)
    expect(decision.reason).toBeNull()
  })

  it('V1023_COLLABORATION: legitimate collaboration stays draftable', () => {
    const decision = replyDraftDecision(lead({ messages: [msg({ sentText: 'We would love to explore a partnership — send over a proposal.' })] }))
    expect(decision.draftable).toBe(true)
  })
})

// ─── WORKSPACE RENDERS THE POLICY ────────────────────────────────────────────

describe('V10.2-3 workspace rendering', () => {
  const src = read('src/components/lead-workspace-simple.tsx')
  const gating = read('src/components/leads/draft-gating.ts')

  it('V1023_RENDER_ACTIONS: the composer renders a control per warning kind', () => {
    // Labels live in the pure policy; the composer renders every action label.
    expect(src).toContain('{block.action.label}')
    expect(gating).toContain('Rescore')
    expect(gating).toContain('Refresh signals')
    expect(gating).toContain('Review thread identity')
    expect(gating).toContain('tab=conversation')
  })

  it('V1023_RENDER_EXCLUSION: the composer states how many turns were excluded', () => {
    expect(src).toContain('excludedContextNote(')
    expect(gating).toContain('excluded from AI context')
  })

  it('V1023_RENDER_BLOCK: suppression/opt-out disables drafting and sending', () => {
    expect(src).toContain('generationGate.hardBlocked')
    expect(src).toContain('contact.allowed')
  })

  it('V1023_RENDER_REPLY: a decline or untrusted turn replaces the Reply button with the why', () => {
    expect(src).toContain('replyDraft.draftable')
    expect(src).toContain('replyDraft.reason')
    expect(src).toContain('lastTrustedInbound')
  })
})
