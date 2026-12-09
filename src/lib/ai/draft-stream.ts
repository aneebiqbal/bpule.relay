import type { Message, Profile, ProofItem } from '@/lib/domain/types'
import type { SelfCheck, DraftResult, DraftInput, DraftVariant, DraftCallLog } from '@/lib/ai/draft'
import { baseDraftSystem, buildUserPrompt, generateDraft, normalizeClientGreeting } from '@/lib/ai/draft'
import type { CostTierName } from '@/lib/ai/routing'
import { hasProvider } from '@/lib/ai/config'
import { sanitizeDraft } from '@/lib/facts/sanitize'
import { generate as runtimeGenerate } from '@/lib/ai/runtime'
import {
  buildQuestionPlanBlock,
  extractExplicitBuyerQuestions,
} from '@/lib/relay/buyer-questions'
import {
  resolveGenerationOutcome,
  type GenerationBlock,
  type GenerationPermission,
  type GenerationPrerequisites,
  type GenerationThreadStatus,
} from '@/lib/relay/draft-generation-state'
import { resolveConversationIntent } from '@/lib/conversation/intent'
import { isExplicitOptOut } from '@/lib/sales/relationship-intelligence'
import {
  evaluateCommunication,
  approvedClaimsFromSender,
  type CommunicationQualityState,
} from '@/lib/relay/message-forge'
import type { MessageStageContext } from '@/lib/writing/engine'

/** The draft plus the quality state the composer must render. */
export type StreamDraftResult = DraftResult & { qualityState?: CommunicationQualityState }

export type DraftStreamEvent =
  | { type: 'status'; message: string }
  | { type: 'proof'; items: ProofItem[] }
  | { type: 'profile'; profile: Profile | null }
  | { type: 'attempt'; attempt: number; model: string; tier: 'cheap' | 'strong' }
  | { type: 'draft'; chunk: string }
  | { type: 'variant'; draft: DraftVariant }
  | { type: 'selfcheck'; pass: boolean; selfCheck: SelfCheck }
  | { type: 'quality'; state: CommunicationQualityState }
  | { type: 'done'; draft: DraftResult; matchedProof: ProofItem | null }
  | { type: 'error'; message: string }
  | { type: 'generation_block'; block: GenerationBlock; leadId: string }
  | { type: 'generation_notice'; block: GenerationBlock; leadId: string }

const SELFCHECK_MARKER = '---SELFCHECK---'

interface RawVariant {
  draft: string
  test_1_reply_or_delete: boolean
  test_1_note: string
  test_2_not_generic: boolean
  test_2_note: string
}

const DRAFT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'draft',
    'test_1_reply_or_delete',
    'test_1_note',
    'test_2_not_generic',
    'test_2_note',
  ],
  properties: {
    draft: { type: 'string' },
    test_1_reply_or_delete: { type: 'boolean' },
    test_1_note: { type: 'string' },
    test_2_not_generic: { type: 'boolean' },
    test_2_note: { type: 'string' },
  },
} as const

/**
 * Streaming draft pipeline with best-of-two support.
 *
 * Two variants are generated in parallel on the cheap model. The stronger one
 * is streamed to the client token-by-token; the weaker one is emitted as a
 * 'variant' event so the UI can show a one-click swap.
 */
// Keep a buffer under the client's own stream timeout so an attempt that
// cannot finish in time is skipped instead of truncated mid-sentence.
const STREAM_BUDGET_MS = 9_500

export async function streamDraft(
  input: DraftInput,
  emit: (e: DraftStreamEvent) => void,
  matchedProof: ProofItem | null,
  profile: Profile | null,
  generationMode: 'standard' | 'premium' = 'standard',
): Promise<StreamDraftResult> {
  const streamStart = Date.now()
  const msRemaining = () => STREAM_BUDGET_MS - (Date.now() - streamStart)
  const hasTimeForAttempt = (minMs: number) => msRemaining() > minMs

  emit({ type: 'profile', profile })

  if (!hasProvider()) {
    // DEMO MODE: No API keys configured. Uses demo-only generateDraft().
    // See generateDraft() JSDoc — NOT the production path.
    emit({ type: 'status', message: 'Writing message...' })
    const demo = await generateDraft(input)
    emit({ type: 'draft', chunk: demo.draftText })
    emit({ type: 'selfcheck', pass: demo.passed, selfCheck: demo.selfCheck })
    emit({ type: 'done', draft: demo, matchedProof })
    return demo
  }

  const verdict = input.score.verdict
  const connectionEstablished = input.lead.connectionAcceptedAt != null
  if (verdict === 'skip' && !connectionEstablished) {
    throw new Error(
      'This lead scored skip. Drafting is only allowed for send and research_more leads.',
    )
  }

  // One authority for what blocks preparation: the five prerequisites. A hard
  // block (permission/identity/sending, or score/research on a cold lead) stops
  // the draft; a stale score on a reply with a verified inbound turn only
  // produces a visible notice and drafting continues.
  const prerequisites = generationPrerequisitesFrom(input)
  const outcome = resolveGenerationOutcome(prerequisites)
  if (outcome.block) {
    const empty = emptyDraftResult(input, outcome.block)
    emit({ type: 'generation_block', block: outcome.block, leadId: input.leadId })
    // Always end with a terminal event so the client never sees a silent,
    // blank note (QA RQA-012).
    emit({ type: 'done', draft: empty, matchedProof })
    return empty
  }
  if (outcome.notice) {
    emit({ type: 'generation_notice', block: outcome.notice, leadId: input.leadId })
  }

  const system = baseDraftSystem(input.styleCard, input.facts)
  let user = buildUserPrompt(input)
  // Reply completeness (REL-QA-009): hand the generator every explicit buyer
  // question before it writes, so it cannot quietly drop one.
  const questionBlock = buildQuestionPlanBlock(
    input.type === 'reply' ? extractExplicitBuyerQuestions(input.conversationContext ?? '') : [],
  )
  if (questionBlock) user = `${user}\n\n${questionBlock}`
  const callLog: DraftCallLog[] = []
  const stageContext = buildStageContext(input)
  const identity = {
    expectedRecipientName: input.extracted.name ?? input.lead.contactName,
    expectedCompany: input.lead.company,
    senderCompany: profile?.company ?? null,
  }
  const grounding = groundingFor(input)
  // Approved first-person evidence: without it, an achievement claim is unsupported.
  const approvedClaims = approvedClaimsFromSender({ proof: matchedProof, profile })

  // Contextual status messages based on message type (no model/tier details)
  const statusMessage = input.type === 'connection' ? 'Writing connection note...'
    : input.type === 'reply' ? 'Preparing reply...'
    : input.type === 'followup' ? 'Writing follow-up...'
    : 'Writing message...'
  emit({ type: 'status', message: statusMessage })

  // Up to two attempts. The first is a normal generation; the second carries
  // the gate's failure reasons, and only when every failure is correctable.
  // A hard failure (identity/permission/grounding/unsupported claim) never
  // gets a second roll — it goes straight to an actionable review state.
  const MAX_ATTEMPTS = 2
  let correctiveReasons: string[] = []
  let lastGate: CommunicationQualityState | null = null
  let lastVariant: ReturnType<typeof normalizeVariant> | null = null

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const userPrompt = correctiveReasons.length > 0
      ? `${user}\n\n${buildQualityFeedback(correctiveReasons)}`
      : user
    const raw = await runtimeGenerate<RawVariant>({
      task: 'FAST_STRUCTURED',
      system,
      user: userPrompt,
      schema: DRAFT_SCHEMA as unknown as Record<string, unknown>,
      maxTokens: 1024,
      temperature: 0.7,
      callSite: 'draft-stream:generate',
      feature: input.type === 'connection' ? 'connection_note' : input.type === 'followup' ? 'follow_up' : input.type === 'reply' ? 'reply' : 'dm',
      leadId: input.leadId,
      skipCache: true,
    })
      .then((r) => {
        callLog.push({ costTier: (r.trace.costTier || 'tier1') as CostTierName, host: r.trace.provider, estimatedCostUsd: r.trace.estimatedCostUsd })
        return r.data
      })
      .catch((err) => {
        console.error('[draft-stream] Generation failed:', err instanceof Error ? err.message : String(err))
        return null
      })

    const variant = raw ? normalizeVariant(raw, input) : null
    if (!variant || variant.draftText.trim().length === 0) break
    lastVariant = variant

    const gate = safeEvaluateCommunication({
      text: variant.draftText,
      channel: input.type,
      strategy: input.strategy ?? null,
      stageContext,
      identity,
      permission: prerequisites.permission,
      threadStatus: prerequisites.threadStatus,
      priorMessages: stageContext.priorMessages ?? [],
      latestInbound: input.type === 'reply' ? latestInboundFor(input) : null,
      grounding,
      approvedClaims,
    })

    if (gate.status === 'PASS') {
      return await streamFinalDraft(
        input,
        emit,
        matchedProof,
        variant,
        null,
        attempt === 1 ? 'Generated.' : 'Regenerated after quality feedback.',
        callLog,
        undefined,
        gate,
      )
    }

    lastGate = gate
    if (gate.status === 'REVIEW') {
      return reviewDraftResult(input, emit, matchedProof, gate, callLog)
    }
    correctiveReasons = gate.reasons
  }

  // Exhausted attempts, or the provider failed / returned empty on the last try.
  if (lastGate && lastGate.status !== 'PASS') {
    // A quality-only failure (too long / generic / AI tell) is not unsafe: the
    // rep gets the text back, flagged for review. An unsafe failure (wrong
    // name or company, cross-lead leak, permission, invented claim) withholds
    // the text entirely.
    if (lastGate.status === 'REGENERATE' && lastVariant && !lastGate.unsafe) {
      const reviewState: CommunicationQualityState = {
        ...lastGate,
        status: 'REVIEW',
        passed: false,
        action: `Needs review before sending: ${lastGate.reasons[0] ?? 'quality check failed'}`,
        actionHint: 'quality',
      }
      return await streamFinalDraft(
        input, emit, matchedProof, lastVariant, null,
        'Needs review after regeneration.', callLog, undefined, reviewState,
      )
    }
    return reviewDraftResult(input, emit, matchedProof, lastGate, callLog)
  }

  // All providers failed or returned empty — use the deterministic fallback,
  // but still run it through the same gate: a fallback is not a bypass.
  emit({ type: 'status', message: 'Using fallback draft' })
  const fallback = buildDeterministicFallback(input, callLog)
  const fallbackGate = safeEvaluateCommunication({
    text: fallback.draftText,
    channel: input.type,
    strategy: input.strategy ?? null,
    stageContext,
    identity,
    permission: prerequisites.permission,
    threadStatus: prerequisites.threadStatus,
    priorMessages: stageContext.priorMessages ?? [],
    latestInbound: input.type === 'reply' ? (input.conversationContext ?? null) : null,
    grounding,
    approvedClaims,
  })
  if (fallbackGate.status === 'REVIEW') {
    return reviewDraftResult(input, emit, matchedProof, fallbackGate, callLog)
  }
  const fallbackResult: StreamDraftResult = {
    ...fallback,
    selfCheck: { ...fallback.selfCheck, qualityGateReasons: fallbackGate.reasons },
    passed: fallback.passed && fallbackGate.passed,
    qualityState: fallbackGate,
  }
  emit({ type: 'draft', chunk: fallbackResult.draftText })
  emit({ type: 'selfcheck', pass: fallbackResult.passed, selfCheck: fallbackResult.selfCheck })
  emit({ type: 'done', draft: fallbackResult, matchedProof })
  return fallbackResult
}

/**
 * The client's latest turn only — not the whole thread. Question coverage and
 * the one-word-answer check must read the last inbound message, so a short
 * answer ("Vault.") is judged as a short answer rather than as a long context.
 */
function latestInboundFor(input: DraftInput): string | null {
  const fromHistory = [...(input.history ?? [])]
    .reverse()
    .find((m) => m.direction === 'inbound' && (m.sentText ?? '').trim())
  if (fromHistory?.sentText) return fromHistory.sentText
  const lines = (input.conversationContext ?? '').split('\n').map((l) => l.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = lines[i].match(/^client\s*:\s*(.*)$/i)
    if (match) return match[1]
  }
  return input.conversationContext || null
}

function buildStageContext(input: DraftInput): MessageStageContext {
  const history = input.history ?? []
  const outbound = history
    .filter((m) => m.direction === 'outbound' && (m.sentText ?? '').trim())
    .map((m) => m.sentText!.trim())
  return {
    prospectName: input.extracted.name ?? input.lead.contactName,
    company: input.lead.company,
    priorMessages: outbound,
    connectionNote: history.find((m) => m.direction === 'outbound' && m.type === 'connection')?.sentText ?? null,
    firstDm: history.find((m) => m.direction === 'outbound' && (m.type === 'dm' || m.type === 'upwork'))?.sentText ?? null,
  }
}

function groundingFor(input: DraftInput): string[] {
  return [
    input.extracted.signalEvidence,
    input.lead.signalEvidence,
    input.lead.verbatimQuote,
    input.lead.company,
    input.extracted.name,
    // Strategy-scoped research and allowed-now facts are approved evidence too;
    // without them a true, sourced claim reads as unsupported.
    ...(input.strategy?.relevantProof ?? []),
    ...(input.strategy?.allowedNow ?? []),
    ...(input.lead.tags ?? []),
  ].filter((v): v is string => Boolean(v && v.trim()))
}

function buildQualityFeedback(reasons: string[]): string {
  return [
    'QUALITY FEEDBACK — your previous draft failed the hard quality gate. Fix every point below and return a new draft:',
    ...reasons.map((r) => `- ${r}`),
    'Return only the corrected draft.',
  ].join('\n')
}

function safeEvaluateCommunication(input: Parameters<typeof evaluateCommunication>[0]): CommunicationQualityState {
  try {
    return evaluateCommunication(input)
  } catch (err) {
    // A gate bug must not silently pass unsafe text, but it must also not
    // dead-end the composer: surface the error and let the rep review.
    console.error('[draft-stream] Quality gate failed:', err instanceof Error ? err.message : String(err))
    return {
      status: 'REVIEW',
      passed: false,
      hardBlock: true,
      unsafe: true,
      reasons: ['The quality gate could not run. Review this draft before sending.'],
      kinds: ['other'],
      blocking: ['The quality gate could not run.'],
      correctable: false,
      action: 'The quality gate could not run. Review this draft before sending.',
      actionHint: 'quality',
      attempts: 0,
    }
  }
}

function reviewDraftResult(
  input: DraftInput,
  emit: (e: DraftStreamEvent) => void,
  matchedProof: ProofItem | null,
  gate: CommunicationQualityState,
  callLog: DraftCallLog[],
): StreamDraftResult {
  const state: CommunicationQualityState = { ...gate, attempts: callLog.length }
  emit({ type: 'quality', state })
  const lastCall = callLog.length > 0 ? callLog[callLog.length - 1] : null
  const modelUsed = lastCall
    ? `${lastCall.host}${lastCall.costTier ? ` (${lastCall.costTier})` : ''}`
    : 'unknown'
  const draft: StreamDraftResult = {
    leadId: input.leadId,
    type: input.type,
    // Never expose the unsafe text: the composer renders the review state.
    draftText: '',
    selfCheck: {
      test1ReplyOrDelete: false,
      test1Note: state.action,
      test2NotGeneric: false,
      test2Note: state.action,
      codeChecks: { companyMentioned: false, specificEvidenceMentioned: false },
      qualityGateReasons: state.reasons,
    },
    passed: false,
    modelUsed,
    attempts: callLog.length,
    strippedNumbers: [],
    hadEmDash: false,
    hadExclamation: false,
    requestedCall: false,
    callLog,
    qualityState: state,
  }
  emit({ type: 'done', draft, matchedProof })
  return draft
}

async function streamFinalDraft(
  input: DraftInput,
  emit: (e: DraftStreamEvent) => void,
  matchedProof: ProofItem | null,
  primary: ReturnType<typeof normalizeVariant>,
  secondary: ReturnType<typeof normalizeVariant> | null,
  pickReason: string,
  callLog: DraftCallLog[],
  escalationReason: string | undefined,
  gate: CommunicationQualityState,
): Promise<StreamDraftResult> {
  // Stream the primary draft in chunks so the UI feels alive.
  const text = primary.draftText
  const chunkSize = 4
  for (let i = 0; i < text.length; i += chunkSize) {
    emit({ type: 'draft', chunk: text.slice(i, i + chunkSize) })
    // Tiny artificial delay so the client sees token-by-token appearance.
    if (i < text.length - chunkSize) {
      await new Promise((r) => setTimeout(r, 8))
    }
  }

  const qualityGatePassed = primary.passed && gate.passed
  const qualityGateReasons = gate.reasons

  if (gate.status !== 'PASS') emit({ type: 'quality', state: gate })
  emit({ type: 'selfcheck', pass: qualityGatePassed, selfCheck: { ...primary.selfCheck, qualityGateReasons } })

  if (secondary) {
    emit({
      type: 'variant',
      draft: {
        draftText: secondary.draftText,
        selfCheck: secondary.selfCheck,
        passed: secondary.passed,
      },
    })
  }

  // Report the provider that actually produced the accepted output
  // The callLog entry for the winning attempt is the LAST one (most recent)
  const winningCall = callLog.length > 0 ? callLog[callLog.length - 1] : null
  const modelUsed = winningCall
    ? `${winningCall.host}${winningCall.costTier ? ` (${winningCall.costTier})` : ''}`
    : 'unknown'

  const draft: StreamDraftResult = {
    leadId: input.leadId,
    type: input.type,
    draftText: primary.draftText,
    selfCheck: { ...primary.selfCheck, qualityGateReasons },
    passed: qualityGatePassed,
    qualityState: gate,
    modelUsed,
    attempts: callLog.length,
    strippedNumbers: primary.strippedNumbers,
    hadEmDash: primary.hadEmDash,
    hadExclamation: primary.hadExclamation,
    requestedCall: primary.requestedCall,
    variant: secondary
      ? {
          draftText: secondary.draftText,
          selfCheck: secondary.selfCheck,
          passed: secondary.passed,
        }
      : undefined,
    pickReason,
    fewShotReason:
      input.fewShotExamples && input.fewShotExamples.length > 0
        ? `Informed by ${input.fewShotExamples.length} real win(s): ${input.fewShotExamples.map((e) => e.company).join(', ')}.`
        : 'No few-shot examples matched this lead.',
    escalationReason,
    callLog,
  }

  emit({ type: 'done', draft, matchedProof })
  return draft
}

function emptyDraftResult(input: DraftInput, block?: GenerationBlock | null): DraftResult {
  const note = block?.reason ?? 'No strategy — needs rescoring.'
  return {
    leadId: input.leadId,
    type: input.type,
    draftText: '',
    selfCheck: {
      test1ReplyOrDelete: false,
      test1Note: note,
      test2NotGeneric: false,
      test2Note: note,
      codeChecks: { companyMentioned: false, specificEvidenceMentioned: false },
    },
    passed: false,
    modelUsed: 'none',
    attempts: 0,
    strippedNumbers: [],
    hadEmDash: false,
    hadExclamation: false,
    requestedCall: false,
    callLog: [],
  }
}

/**
 * Read the five preparation prerequisites off the draft input. Deterministic:
 * a missing score stays missing (never fabricated), and an unverified inbound
 * turn is reported as such.
 */
function generationPrerequisitesFrom(input: DraftInput): GenerationPrerequisites {
  const history = input.history ?? []
  const inboundTexts = history
    .filter((m) => m.direction === 'inbound' && (m.sentText ?? '').trim())
    .map((m) => (m.sentText ?? '').trim())
  const permission = deriveGenerationPermission(input, inboundTexts)

  return {
    type: input.type,
    canonicalScore: input.canonicalScore ?? input.lead.canonicalScore ?? null,
    scoreVersion: input.lead.scoreVersion ?? null,
    researchCompleteness: extractionCompletenessFrom(input.lead.canonicalIntelligence),
    hasMaterial: hasResearchMaterial(input),
    hasProfile: Boolean(input.profile),
    hasReplyContext: input.type === 'reply' && Boolean((input.conversationContext ?? '').trim()),
    threadStatus: deriveThreadStatusFromMessages(history, input.type),
    permission: permission.permission,
    permissionReason: permission.reason,
    // Drafting is preparation, not sending: a send-time lock is enforced by
    // /contact and must not dead-end the composer.
    // shortcut: sending restrictions are enforced at send time; add them here
    // only when a draft itself becomes a sending action.
    sendingRestricted: false,
    sendingReason: null,
    messageJob: input.strategy?.messageJob ?? null,
  }
}

function deriveGenerationPermission(
  input: DraftInput,
  inboundTexts: string[],
): { permission: GenerationPermission; reason: string | null } {
  if (input.lead.status === 'dead') {
    return { permission: 'blocked', reason: 'This lead is marked do-not-contact. Outreach and sending are blocked.' }
  }
  if (input.lead.status === 'no') {
    return { permission: 'blocked', reason: 'This lead is closed as not interested. Outreach and sending are blocked.' }
  }
  const remote = input.lead.remoteEligibility as { eligibility?: string; reason?: string } | null | undefined
  if (remote?.eligibility === 'INELIGIBLE') {
    return { permission: 'blocked', reason: `Remote barrier: ${remote.reason ?? 'not compatible with remote work'}.` }
  }
  const intent = resolveConversationIntent(inboundTexts)
  if (intent.class === 'NEGATIVE' && isExplicitOptOut(intent.decidingText)) {
    return {
      permission: 'opted_out',
      reason: `They asked not to be contacted ("${intent.decidingText}"). All outreach is blocked.`,
    }
  }
  // A decline or a closed thread is not a sendable conversation. It is not an
  // opt-out (the relationship layer keeps it reviewable), but no draft may be
  // presented as ready: the quality gate turns this into a review state.
  if (intent.class === 'NEGATIVE') {
    return {
      permission: 'requires_review',
      reason: `They declined ("${intent.decidingText ?? 'not interested'}"). Review before any further outreach.`,
    }
  }
  if (intent.class === 'CLOSED') {
    return {
      permission: 'requires_review',
      reason: 'This conversation is closed. Review before drafting anything further.',
    }
  }
  return { permission: 'permitted', reason: null }
}

/**
 * Thread identity from the messages themselves. An inbound turn is trusted
 * only with a VERIFIED record; for a reply the latest inbound is the one being
 * answered, so it is the one that must verify.
 */
function deriveThreadStatusFromMessages(
  messages: Message[],
  type: DraftInput['type'],
): GenerationThreadStatus {
  const inbound = messages.filter((m) => m.direction === 'inbound' && (m.sentText ?? '').trim())
  if (inbound.length === 0) return 'NO_THREAD'
  if (inbound.some((m) => m.threadStatus === 'DISMISSED')) return 'DISMISSED'
  if (type === 'reply') {
    const latest = [...inbound].sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? '')).at(-1)
    return latest?.threadStatus === 'VERIFIED' ? 'VERIFIED' : 'UNVERIFIED'
  }
  return inbound.every((m) => m.threadStatus === 'VERIFIED') ? 'VERIFIED' : 'UNVERIFIED'
}

function hasResearchMaterial(input: DraftInput): boolean {
  return Boolean(
    input.extracted.signalEvidence?.trim()
    || input.lead.rawInput?.trim()
    || input.lead.inboundMessage?.trim()
    || (input.lead.tags ?? []).length > 0,
  )
}

function extractionCompletenessFrom(
  canonical: Record<string, unknown> | null | undefined,
): number | null {
  const score = (canonical?.extractionCompleteness as { score?: unknown } | null | undefined)?.score
  return typeof score === 'number' && Number.isFinite(score) ? score : null
}

function buildDeterministicFallback(input: DraftInput, callLog: DraftCallLog[]): DraftResult {
  // BUG-47: the greeting carries the client's first name on every fallback too.
  const draftText = normalizeClientGreeting(fallbackText(input), input)
  const codeChecks = deterministicChecks(draftText, {
    company: input.lead.company,
    evidence: input.extracted.signalEvidence,
  })
  const sanitized = sanitizeDraft(draftText, input.facts)
  const passed = Boolean(codeChecks.companyMentioned && codeChecks.specificEvidenceMentioned && sanitized.strippedNumbers.length === 0 && !sanitized.requestedCall)

  const lastCall = callLog.length > 0 ? callLog[callLog.length - 1] : null
  const modelUsed = lastCall
    ? `${lastCall.host}${lastCall.costTier ? ` (${lastCall.costTier})` : ''}`
    : 'deterministic-fallback'

  return {
    leadId: input.leadId,
    type: input.type,
    draftText: sanitized.text,
    selfCheck: {
      test1ReplyOrDelete: false,
      test1Note: 'Fallback draft used because model variants failed.',
      test2NotGeneric: codeChecks.specificEvidenceMentioned,
      test2Note: codeChecks.specificEvidenceMentioned
        ? 'Draft references lead-specific evidence.'
        : 'Draft is generic because source evidence was missing.',
      codeChecks,
    },
    passed,
    modelUsed,
    attempts: callLog.length,
    strippedNumbers: sanitized.strippedNumbers,
    hadEmDash: sanitized.hadEmDash,
    hadExclamation: sanitized.hadExclamation,
    requestedCall: sanitized.requestedCall,
    callLog,
  }
}

function fallbackText(input: DraftInput): string {
  const name = input.extracted.name ?? input.lead.contactName ?? 'there'
  const firstName = name.split(' ')[0]
  const company = input.lead.company
  const title = (input.extracted.title ?? input.lead.contactTitle ?? '').split(/\s*[·|\-–]\s+/)[0].trim()
  const observation = buildSpecificObservation(input, title, company)

  if (input.type === 'connection') {
    const openers = [
      `Hi ${firstName}, ${observation} Would be good to connect.`,
      `Hi ${firstName}, ${observation} Reaching out because the overlap is real.`,
      `Hi ${firstName}, ${observation} Happy to connect.`,
    ]
    return openers[Math.abs(hashCode(company)) % openers.length]
  }

  if (input.type === 'followup') {
    return `Hi ${firstName}, following up on my last note. If the timing is not right for ${company}, a quick "not now" is perfect.`
  }

  if (input.type === 'upwork') {
    return `Hi ${firstName}, ${observation} I can help ${company} ship this. Happy to share a short approach in one reply.`
  }

  if (input.type === 'reply') {
    // For replies, acknowledge their message — never pitch
    return `Hi ${firstName}, thanks for getting back. No pressure — just wanted to leave the door open if anything comes up.`
  }

  // DM: varied, specific openers
  const dmOpeners = [
    `Hi ${firstName}, ${observation} What is the hardest part of that at ${company} right now?`,
    `Hi ${firstName}, ${observation} Quick question — how are you approaching it at ${company}?`,
    `Hi ${firstName}, ${observation} I have one specific idea that may be relevant for ${company}.`,
  ]
  return dmOpeners[Math.abs(hashCode(company + title)) % dmOpeners.length]
}

/** Simple deterministic hash for picking a varied opener. */
function hashCode(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0
  return h
}

/**
 * Build a specific, unique observation from lead evidence.
 * Extracts real details — initiatives, tech, posts — so every message feels
 * personal instead of copy-pasted. Falls back to title+company only when the
 * lead has zero signal evidence.
 */
function buildSpecificObservation(input: DraftInput, title: string, company: string): string {
  const evidence = (input.extracted.signalEvidence ?? '').toLowerCase()
  const tags = input.lead.tags ?? []
  const role = input.extracted.roleCategory

  // Extract a concrete initiative/tech mention from evidence
  const techMatches = evidence.match(/\b(ai|machine learning|llm|genai|react|python|rust|kubernetes|aws|cloud|automation|cybersecurity|zero trust|iam|data|analytics|scaling|hiring|building|launching)\b/g)
  // Never open with surveillance ("saw/noticed/came across your ..."): the
  // deterministic fallback must satisfy the same gate as a model draft.
  const overlap = (subject: string) => `${subject} is relevant to the work I do.`
  if (techMatches && techMatches.length > 0) {
    const unique = [...new Set(techMatches)].slice(0, 3)
    return overlap(`the ${unique.join(', ')} work at ${company}`)
  }

  // Use tags (lead-specific)
  if (tags.length > 0) {
    return overlap(`the ${tags.slice(0, 2).join(' and ')} work at ${company}`)
  }

  // Role-based specificity
  if (role && role !== 'other' && role !== 'hiring_manager_recruiter') {
    return overlap(`the ${role.replace(/_/g, ' ')} work at ${company}`)
  }

  // Fallback to title+company
  if (title) {
    return overlap(`your work as ${title.toLowerCase()} at ${company}`)
  }

  return `came across ${company}.`
}

function variantScore(v: {
  passed: boolean
  selfCheck: { test1ReplyOrDelete: boolean; test2NotGeneric: boolean; codeChecks: SelfCheck['codeChecks'] }
}): number {
  let s = v.passed ? 4 : 0
  s += v.selfCheck.test1ReplyOrDelete ? 2 : 0
  s += v.selfCheck.test2NotGeneric ? 2 : 0
  s += v.selfCheck.codeChecks.companyMentioned ? 1 : 0
  s += v.selfCheck.codeChecks.specificEvidenceMentioned ? 1 : 0
  return s
}

function normalizeVariant(
  raw: RawVariant,
  input: DraftInput,
): {
  draftText: string
  selfCheck: SelfCheck
  passed: boolean
  strippedNumbers: string[]
  hadEmDash: boolean
  hadExclamation: boolean
  requestedCall: boolean
} {
  // BUG-47: normalize the greeting once, after generation, for every variant —
  // the model path and the deterministic fallback must behave identically.
  const cleaned = normalizeClientGreeting((raw.draft ?? '').trim() || fallbackText(input), input)
  const codeChecks = deterministicChecks(cleaned, {
    company: input.lead.company,
    evidence: input.extracted.signalEvidence,
  })
  const sanitized = sanitizeDraft(cleaned, input.facts)
  // Lenient gate: only reject if the model output is truly broken (empty,
  // contains a hard-sell call request, or is shorter than a valid message).
  // We trust the model — it was given rich lead context and a detailed prompt.
  // Over-strict gates caused every draft to fall back to the generic template.
  const tooShort = sanitized.text.trim().split(/\s+/).length < 8
  const passed = !tooShort && !sanitized.requestedCall && sanitized.strippedNumbers.length === 0
  let draftText = sanitized.text

  // Fix AI-looking em-dash after name: "Hi John - ..." → "Hi John, ..."
  draftText = fixEmDashNameFormat(draftText, input.extracted.name)

  return {
    draftText,
    selfCheck: {
      test1ReplyOrDelete: Boolean(raw.test_1_reply_or_delete),
      test1Note: raw.test_1_note || '',
      test2NotGeneric: Boolean(raw.test_2_not_generic),
      test2Note: raw.test_2_note || '',
      codeChecks,
    },
    passed,
    strippedNumbers: sanitized.strippedNumbers,
    hadEmDash: sanitized.hadEmDash,
    hadExclamation: sanitized.hadExclamation,
    requestedCall: sanitized.requestedCall,
  }
}

/**
 * Fix AI-looking em-dash patterns after names.
 * "Hi John - came across..." → "Hi John, came across..."
 * "John - I noticed..." → "John, I noticed..."
 */
function fixEmDashNameFormat(text: string, prospectName: string | null): string {
  if (!text || !prospectName) return text

  const firstName = prospectName.split(/\s+/)[0]
  if (!firstName || firstName.length < 2) return text

  const escaped = firstName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  // "Hi/Hey/Hello Name -" → "Hi/Hey/Hello Name,"
  text = text.replace(
    new RegExp(`^(hi|hey|hello)\\s+${escaped}\\s*[\\u2014\\u2013-]\\s*`, 'i'),
    `$1 ${firstName}, `,
  )

  // "Name -" at start of line → "Name,"
  text = text.replace(
    new RegExp(`(^|\\n)\\s*${escaped}\\s*[\\u2014\\u2013-]\\s*`, 'i'),
    `$1${firstName}, `,
  )

  return text
}

function pickBestVariant(
  a: ReturnType<typeof normalizeVariant> | null,
  b: ReturnType<typeof normalizeVariant> | null,
): {
  primary: ReturnType<typeof normalizeVariant>
  secondary: ReturnType<typeof normalizeVariant> | null
  pickReason: string
} {
  if (a && !b) return { primary: a, secondary: null, pickReason: 'Only variant A succeeded.' }
  if (b && !a) return { primary: b, secondary: null, pickReason: 'Only variant B succeeded.' }
  if (!a && !b) {
    // Unreachable in practice because we guard upstream, but satisfies types.
    throw new Error('Both variants failed.')
  }

  const sa = variantScore(a!)
  const sb = variantScore(b!)

  if (sa >= sb) {
    return {
      primary: a!,
      secondary: b,
      pickReason:
        sa === sb
          ? 'Both variants scored the same. Showing variant A by default.'
          : 'Variant A scored higher on self-check + code checks.',
    }
  }

  return {
    primary: b!,
    secondary: a,
    pickReason: 'Variant B scored higher on self-check + code checks.',
  }
}

function deterministicChecks(
  draft: string,
  leadTokens: { company: string | null; evidence: string | null },
): SelfCheck['codeChecks'] {
  const c = leadTokens.company?.toLowerCase() ?? ''
  const evidenceWords =
    leadTokens.evidence
      ?.toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length >= 5) ?? []

  // Company mention: check full name OR first token (e.g. "Search" from "Search HI")
  const companyTokens = c.split(/\s+/).filter(Boolean)
  const companyMentioned = c.length > 0
    ? draft.toLowerCase().includes(c) || companyTokens.some((t) => t.length > 2 && draft.toLowerCase().includes(t))
    : true
  // Evidence: check if ANY evidence word appears (lenient — model may paraphrase)
  const specificEvidenceMentioned = evidenceWords.length === 0 || evidenceWords.some((w) =>
    draft.toLowerCase().includes(w),
  )
  return { companyMentioned, specificEvidenceMentioned }
}

function parseSelfCheckBlock(raw: string): {
  test_1_reply_or_delete?: boolean
  test_1_note?: string
  test_2_not_generic?: boolean
  test_2_note?: string
} | null {
  const cleaned = raw
    .replace(/^```(?:json)?\s*\n?/i, '')
    .replace(/\n?```\s*$/i, '')
    .trim()
  const lastObj = cleaned.lastIndexOf('{')
  const lastClose = cleaned.lastIndexOf('}')
  if (lastObj >= 0 && lastClose > lastObj) {
    try {
      return JSON.parse(cleaned.slice(lastObj, lastClose + 1)) as Record<string, unknown>
    } catch {
      // Fall through.
    }
  }
  return null
}

export { baseDraftSystem, buildUserPrompt, generateDraft }
