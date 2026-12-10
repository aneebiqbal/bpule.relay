import type { OutreachStrategy, MessageMode } from '@/lib/domain/types'
import {
  BANNED_PHRASES,
  AI_TELL_PHRASES,
  evaluateMessageStage,
  type MessageStage,
  type MessageStageContext,
} from '@/lib/writing/engine'
import { ARTIFACT_LIMITS, countFor, type ArtifactLimitKey } from '@/lib/relay/artifact-limits'
import { assessQuestionCoverage, extractExplicitBuyerQuestions, hasInventedAvailability } from '@/lib/relay/buyer-questions'
import { verifyClaims } from '@/lib/relay/claim-grounding'
import { validateRecipientGreeting } from '@/lib/identity/greeting'

/**
 * Failure taxonomy for the communication quality gate. The kind decides the
 * recovery: `generic`/`ai_tell`/`name`/`company`/`brevity`/`repetition`/
 * `tone`/`question_coverage` are fixable by one regeneration with the reasons;
 * `identity`/`permission`/`unsupported_claim`/`grounding` can never be sent
 * and go straight to human review.
 */
export type QualityFailureKind =
  | 'identity'
  | 'company'
  | 'name'
  | 'generic'
  | 'ai_tell'
  | 'brevity'
  | 'repetition'
  | 'tone'
  | 'permission'
  | 'unsupported_claim'
  | 'grounding'
  | 'question_coverage'
  | 'other'

/** Kinds a single regeneration with the failure reasons can fix. */
const REGENERATABLE_KINDS: ReadonlySet<QualityFailureKind> = new Set([
  'generic', 'ai_tell', 'name', 'company', 'brevity', 'repetition',
  'tone', 'question_coverage', 'other',
])

export interface MessageIdentityContext {
  /** The recipient this message is for. A greeting naming someone else is a hard failure. */
  expectedRecipientName?: string | null
  expectedCompany?: string | null
  /** The sender's own company — never treated as a wrong-company leak. */
  senderCompany?: string | null
  /** Other leads on the same BD's book — cross-lead context must never leak. */
  otherRecipientNames?: string[]
  otherCompanies?: string[]
}

interface Failure {
  kind: QualityFailureKind
  reason: string
}

export interface MessageEvaluation {
  passed: boolean
  score: number
  reasons: string[]
  kinds: QualityFailureKind[]
  /** Failures no regeneration can fix (identity/permission/grounding/claims). */
  blocking: string[]
  /** True when every failure is fixable by one regeneration pass. */
  correctable: boolean
  failures: Failure[]
}

/** Communication permission as derived by the draft path / relationship layer. */
export type CommunicationPermissionState = 'permitted' | 'requires_review' | 'opted_out' | 'blocked' | 'unknown'

export interface CommunicationGateInput {
  text: string
  channel: string
  strategy?: OutreachStrategy | null
  stage?: MessageStage
  stageContext?: MessageStageContext
  identity?: MessageIdentityContext
  permission?: CommunicationPermissionState | string | null
  /** Identity verification of the latest inbound turn. */
  threadStatus?: string | null
  /** Earlier outbound texts on this thread, for repetition. */
  priorMessages?: string[]
  /** The latest inbound turn a reply must answer. */
  latestInbound?: string | null
  /** Approved evidence; a specific number/claim absent from it is unsupported. */
  grounding?: string[] | null
  /** Approved first-person claims from the sender's proof / sender-review facts. */
  approvedClaims?: string[] | null
}

export interface CommunicationQualityState {
  status: 'PASS' | 'REGENERATE' | 'REVIEW'
  passed: boolean
  /** True when any check failed — the text must not be sent as-is. */
  hardBlock: boolean
  /**
   * True when the failure makes the text unsafe to show (wrong recipient,
   * cross-lead leak, permission, invented claim). Quality-only failures
   * (generic/long/AI-tell) are not unsafe: the rep may edit and send.
   */
  unsafe: boolean
  reasons: string[]
  kinds: QualityFailureKind[]
  /** Failures that cannot be regenerated away; empty when correctable. */
  blocking: string[]
  correctable: boolean
  /** One-line action the composer renders. */
  action: string
  actionHint: 'identity' | 'permission' | 'grounding' | 'quality' | null
  attempts: number
}

/** One benchmark fixture: a draft + context + the gate status it must produce. */
export interface CommunicationBenchmarkCase {
  id: string
  channel: string
  draft: string
  expect: 'PASS' | 'REGENERATE' | 'REVIEW'
  stage?: MessageStage
  expectedRecipientName?: string | null
  expectedCompany?: string | null
  otherRecipientNames?: string[]
  otherCompanies?: string[]
  permission?: string | null
  threadStatus?: string | null
  priorMessages?: string[]
  latestInbound?: string | null
  grounding?: string[] | null
  strategy?: OutreachStrategy | null
  note?: string
}

export interface CommunicationBenchmarkCaseResult {
  id: string
  expect: 'PASS' | 'REGENERATE' | 'REVIEW'
  status: 'PASS' | 'REGENERATE' | 'REVIEW'
  passed: boolean
  kinds: QualityFailureKind[]
  blocking: string[]
  reasons: string[]
  identityOrPermissionFailure: boolean
  falsePositive: boolean
  matchesExpect: boolean
}

export interface CommunicationBenchmarkResult {
  fixtureVersion: string
  total: number
  pass: number
  regenerate: number
  review: number
  mismatches: string[]
  identityOrPermissionFalsePositives: number
  cases: CommunicationBenchmarkCaseResult[]
}

/**
 * Premium Message Forge
 *
 * For important first-touch outreach, generates 2-3 DIFFERENT strategies cheaply,
 * evaluates them, and produces final copy from the best one.
 *
 * This is the quality gate that prevents the bad patterns:
 * - surveillance-like openings
 * - unsupported budget inferences
 * - generic agency pitches
 * - weak CTAs
 * - AI tells
 */

export interface StrategyCandidate {
  mode: MessageMode
  label: string
  description: string
  systemAddition: string
}

export interface ForgedMessage {
  text: string
  strategy: OutreachStrategy
  mode: MessageMode
  qualityScore: number
  passed: boolean
  failureReasons: string[]
}

/**
 * Generate strategy candidates for a lead.
 * Each candidate is a different approach angle.
 */
export function generateStrategyCandidates(
  strategy: OutreachStrategy,
): StrategyCandidate[] {
  const candidates: StrategyCandidate[] = []

  candidates.push({
    mode: strategy.mode,
    label: 'Primary',
    description: `Auto-selected: ${strategy.mode}`,
    systemAddition: '',
  })

  if (strategy.mode !== 'relevant_question' && strategy.relevantProof.length === 0) {
    candidates.push({
      mode: 'relevant_question',
      label: 'Question-led',
      description: 'Lead with a specific, relevant question',
      systemAddition: 'Open with a genuine question the prospect can answer in one sentence. No pitch, no proof dump.',
    })
  }

  if (strategy.mode !== 'proof_led' && strategy.relevantProof.length > 0) {
    candidates.push({
      mode: 'proof_led',
      label: 'Proof-led',
      description: 'Lead with relevant credibility',
      systemAddition: 'Reference one specific relevant project or capability. Keep it to one line. Then ask a question.',
    })
  }

  if (strategy.mode !== 'warm_conversational') {
    candidates.push({
      mode: 'warm_conversational',
      label: 'Conversational',
      description: 'Warm, human, no pitch',
      systemAddition: 'Sound like one professional writing to another. No sales language. A small observation or question, nothing more.',
    })
  }

  if (strategy.mode !== 'technical_peer' && strategy.tone.includes('technical')) {
    candidates.push({
      mode: 'technical_peer',
      label: 'Technical peer',
      description: 'Peer-level technical credibility',
      systemAddition: 'Write as a fellow engineer. Technical specificity is the credibility signal. No business jargon.',
    })
  }

  return candidates.slice(0, 3)
}

/**
 * Evaluate a generated message against hard quality gates.
 * Returns pass/fail with specific failure reasons.
 */
export function stageForChannel(channel: string): MessageStage {
  switch (channel.toLowerCase()) {
    case 'connection':
      return 'connection'
    case 'followup':
    case 'follow_up':
      return 'follow_up'
    case 'reply':
      return 'reply'
    default:
      return 'first_dm'
  }
}

import { hasUnfilledValues } from './unfilled-values'
export { hasUnfilledValues }

function stageIssueKind(issue: string): QualityFailureKind {
  if (/greeting names/i.test(issue)) return /different lead/i.test(issue) ? 'identity' : 'name'
  if (/belongs to a different lead/i.test(issue)) return 'identity'
  if (/too long|too short|length/i.test(issue)) return 'brevity'
  if (/repeat|similar|following up|empty/i.test(issue)) return 'repetition'
  if (/surveillance|pitch|meeting|CTA|urgency|guilt|generic|acknowledgment/i.test(issue)) return 'tone'
  return 'other'
}

export function evaluateMessage(
  text: string,
  strategy: OutreachStrategy | null,
  channel: string,
  stage?: MessageStage,
  stageContext: MessageStageContext = {},
  identity?: MessageIdentityContext,
): MessageEvaluation {
  const failures: Failure[] = []
  let score = 100

  const lower = text.toLowerCase()
  const add = (kind: QualityFailureKind, reason: string) => {
    failures.push({ kind, reason })
  }

  // The stage gates differ per message type; when the caller does not say,
  // read it off the channel so a follow-up is never judged as a first DM.
  // The recipient identity rides along so the engine's name gates actually run.
  const resolvedStage = stage ?? stageForChannel(channel)
  const resolvedContext: MessageStageContext = {
    ...stageContext,
    prospectName: stageContext.prospectName ?? identity?.expectedRecipientName ?? null,
    company: stageContext.company ?? identity?.expectedCompany ?? null,
    otherRecipientNames: stageContext.otherRecipientNames ?? identity?.otherRecipientNames ?? [],
    otherCompanies: stageContext.otherCompanies ?? identity?.otherCompanies ?? [],
  }
  const stageResult = evaluateMessageStage(text, resolvedStage, resolvedContext)
  if (!stageResult.passed) {
    for (const issue of stageResult.issues) {
      add(stageIssueKind(issue), `[${resolvedStage}] ${issue}`)
    }
    score -= stageResult.issues.length * 10
  }


  // 0. Unfilled values. "a -month free trial with / support" is a draft
  //    written around facts that were never extracted; it must not be
  //    copied or logged.
  if (hasUnfilledValues(text)) {
    add('other', 'Contains an empty value or broken placeholder (e.g. "-month", "with /", "{{...}}")')
    score -= 50
  }

  // 1. Surveillance-like opening
  if (/^(hey|hi|hello)\s+\w+,?\s*(i noticed|i saw|i came across|i was looking at|i found your)/i.test(lower)) {
    add('grounding', 'Opens with surveillance language ("I noticed/saw/came across")')
    score -= 30
  }

  // 2. Unsupported budget inference — any mention of budget linked to
  //    funding context, or assuming budget from company state. A budget the
  //    client themselves stated (present in the strategy's safe context) is a
  //    fact, not an assumption.
  const budgetStated =
    /\bbudget\b/i.test(strategy?.safeTrigger ?? '') || /\bbudget\b/i.test(strategy?.leadContext ?? '')
  if (/\b(budget|spend|afford)\b.*\b(raised|funding|series|seed|investment|round|backed|closed)\b|\b(raised|funding|series|round|builders round).*\b(budget|spend|afford)\b/i.test(lower)) {
    add('unsupported_claim', 'Assumes funding = available budget')
    score -= 40
  }
  else if (!budgetStated && /\b(gives? you|have|has|with).*\b(some\s+)?budget\b/i.test(lower)) {
    add('unsupported_claim', 'Assumes prospect has budget to spend')
    score -= 40
  }

  // 3. Generic agency language
  if (/\b(full[- ]service|end[-to[-]end|one[- ]stop|we offer|our services|we specialize in)\b/i.test(lower)) {
    add('generic', 'Uses generic agency language')
    score -= 25
  }

  // 4. Excessive praise
  if (/\b(amazing|incredible|impressive|fantastic|brilliant|love what you|great work|regular read|good read|great read|solid read)\b/i.test(lower)) {
    add('tone', 'Excessive praise')
    score -= 20
  }

  // 5. Generic CTA
  if (/\b(let me know if (that|this) sounds helpful|thoughts\?|would love to connect|can we schedule|hop on a (call|chat))\b/i.test(lower)) {
    add('tone', 'Generic or call-seeking CTA')
    score -= 20
  }

  // 6. AI tells
  for (const phrase of AI_TELL_PHRASES) {
    if (lower.includes(phrase.toLowerCase())) {
      add('ai_tell', `AI tell: "${phrase}"`)
      score -= 15
      break
    }
  }

  for (const phrase of BANNED_PHRASES) {
    if (lower.includes(phrase.toLowerCase())) {
      add('ai_tell', `Banned phrase: "${phrase}"`)
      score -= 15
      break
    }
  }

  // 7. Em dash abuse
  const emDashCount = (text.match(/[\u2014\u2013]/g) ?? []).length
  if (emDashCount > 1) {
    add('tone', `Em dash abuse (${emDashCount} em/en dashes)`)
    score -= 10
  }

  // 8. Excessive length for channel — enforced from the shared artifact map so
  //    the server gate always matches the workspace UI counter.
  const wordCount = text.trim().split(/\s+/).filter(Boolean).length
  const artifactLimit = ARTIFACT_LIMITS[channel.toLowerCase() as ArtifactLimitKey]
  if (artifactLimit) {
    const count = countFor(artifactLimit.kind, text)
    if (count > artifactLimit.max) {
      add('brevity', `Too long for ${channel.toLowerCase()} (${count} ${artifactLimit.label}, max ${artifactLimit.max})`)
      score -= 15
    }
  }

  // 9. Could be sent to 100 other leads?
  const genericPatterns = [
    /\b(i help teams|i help companies|i work with (?:teams|companies|businesses)|businesses like yours)\b/i,
    /\b(as a (software|senior|experienced|full[- ]stack))\b/i,
    /\b(i am reaching out because|i wanted to reach out because)\b/i,
  ]
  for (const pattern of genericPatterns) {
    if (pattern.test(lower)) {
      add('generic', 'Generic enough to send to 100 other leads')
      score -= 25
      break
    }
  }

  // 10. Fake familiarity
  if (/\b(i have been following|i have been watching|i have been keeping up)\b/i.test(lower)) {
    add('grounding', 'Claims fake familiarity')
    score -= 20
  }

  // 11. Emoji check
  if (/[\u{1F300}-\u{1F9FF}]/u.test(text)) {
    add('tone', 'Contains emoji')
    score -= 10
  }

  // 12. Exclamation marks
  if (/!/.test(text)) {
    add('tone', 'Contains exclamation mark')
    score -= 10
  }

  // 13. Unnatural cleverness
  if (/\b(speaking of|fun enough|here is the thing|plot twist|hot take)\b/i.test(lower)) {
    add('tone', 'Unnatural cleverness / forced casual')
    score -= 15
  }

  // 14. Sender voice mismatch (we can't fully check this without the profile,
  //     but flag obvious "we" usage for solo senders)
  if (/\b(we can help|our team|we have|we are a)\b/i.test(lower)) {
    add('tone', 'Uses "we" for a solo sender')
    score -= 15
  }

  // 15b. Outreach failure patterns the writer must not produce
  const outreachTells: Array<{ pattern: RegExp; reason: string; kind: QualityFailureKind }> = [
    { pattern: /\bsaw your post\b/i, reason: 'Opens by proving we scraped a post', kind: 'grounding' },
    { pattern: /\bthis caught my eye\b/i, reason: 'Fake personalization ("caught my eye")', kind: 'grounding' },
    { pattern: /\bcongrats on\b/i, reason: 'Manufactured compliment', kind: 'tone' },
    { pattern: /\bover the past \d+ years\b/i, reason: 'Credential dump', kind: 'unsupported_claim' },
    { pattern: /\bwe specialize in\b/i, reason: 'Agency credential dump', kind: 'generic' },
    { pattern: /\bi can write (up )?a quick (analysis|read|audit)\b/i, reason: 'Unsolicited analysis offer', kind: 'tone' },
    { pattern: /\bwould that be useful\??\b/i, reason: 'Soft fake CTA', kind: 'tone' },
    { pattern: /\bjust following up\b|\bchecking in\b|\bbumping this\b/i, reason: 'Empty follow-up', kind: 'repetition' },
    { pattern: /\bwe(?:'re| are) hiring\b|\bi(?:'m| am) hiring\b/i, reason: 'Echoes prospect hiring voice as if the sender is hiring', kind: 'tone' },
    { pattern: /\b(?:great|solid|excellent|fantastic|amazing|brilliant|awesome)\s+(?:post|article|thread|write[- ]?up|content|work|profile)\b/i, reason: 'Empty praise opener', kind: 'tone' },
    { pattern: /\b(enjoyed (?:reading|your)|love (?:your|the) (?:post|article|work|content)|well said|really interesting|great to see)\b/i, reason: 'Empty praise', kind: 'tone' },
    { pattern: /\bi work on similar (?:problems|things|stuff)\b/i, reason: 'Vague shared-work claim', kind: 'generic' },
    // Surveillance openers without a leading "I": "Hi Rina, noticed your focus
    // on...", "saw the platform engineer roles you're hiring for". The existing
    // opener rules require "I noticed", so these slipped through.
    { pattern: /\b(?:noticed|saw|came across|was looking at|found)\s+your\s+(?:focus|attention|role|roles|hire|hiring|recent|latest|new|post|article|thread|profile|work|company)\b/i, reason: 'Surveillance opener ("noticed/saw your ...")', kind: 'grounding' },
    { pattern: /\b(?:noticed|saw|came across|found)\s+(?:the\s+)?[\w-]+\s+(?:roles?|hiring|hire|post|article|thread|update|launch|funding|raise|series)\b/i, reason: 'Surveillance opener ("saw the ... roles/post")', kind: 'grounding' },
    { pattern: /\b(?:saw|noticed|seen)\s+(?:that\s+)?[A-Z][\w&' -]{2,40}\s+(?:is|are)\s+(?:hiring|building|shipping|launching|raising|growing)\b/i, reason: 'Surveillance opener ("saw <company> is hiring")', kind: 'grounding' },
    { pattern: /\byour focus on\b/i, reason: 'Vague surveillance framing ("your focus on ...")', kind: 'generic' },
    // Shared-space / peer claims without verified sender proof — the sender's
    // Revenue Identity/proof must support "I work in this space" claims.
    { pattern: /\bi\s+work\s+in\s+(?:this|the\s+(?:same|that))\s+space\b/i, reason: 'Unsupported shared-space claim — no verified sender proof', kind: 'unsupported_claim' },
    { pattern: /\bi(?:'m| am)\s+(?:also\s+)?(?:in|part\s+of)\s+(?:this|the)\s+(?:same\s+)?space\b/i, reason: 'Unsupported shared-space claim — no verified sender proof', kind: 'unsupported_claim' },
  ]
  for (const { pattern, reason, kind } of outreachTells) {
    if (pattern.test(lower)) {
      add(kind, reason)
      score -= 20
    }
  }

  const questionCount = (text.match(/\?/g) ?? []).length
  if (questionCount > 1) {
    add('tone', 'Multiple questions / CTAs — one job only')
    score -= 20
  }

  if (strategy?.wordBudget && wordCount > strategy.wordBudget.max) {
    add('brevity', `Over strategy word budget (${wordCount} > ${strategy.wordBudget.max})`)
    score -= 15
  }

  if (strategy?.messageJob === null || strategy?.contact?.messageRecommended === false) {
    if (text.trim().length > 0) {
      add('permission', 'A message was written when silence was the correct result')
      score -= 40
    }
  }

  // 15. No specific personalization — check if the message references
  // anything from the lead context, safe trigger, or proof
  const hasPersonalizationMaterial = Boolean(
    strategy?.leadContext || strategy?.safeTrigger || (strategy?.relevantProof ?? []).length,
  )
  let hasSomeSpecificity = false
  // Connection notes are short by design, so the old `wordCount > 20` skipped
  // them entirely and generic notes passed. They must still name a concrete
  // artifact; a DM keeps the longer threshold.
  const proactiveChannel = channel.toLowerCase() === 'dm'
    || channel.toLowerCase() === 'connection'
    || channel.toLowerCase() === 'upwork'
  const specificityThreshold = channel.toLowerCase() === 'connection' ? 8 : 20
  if (
    strategy &&
    hasPersonalizationMaterial &&
    wordCount >= specificityThreshold &&
    // Only proactive outreach must carry lead-specific evidence. A reply answers
    // the prospect's own words; a referral or closure earns a short human note,
    // not a re-reading of their profile.
    proactiveChannel
  ) {
    const textLower = lower
    // Normalize separators so "event-sourcing" matches "event sourcing".
    const normText = textLower.replace(/[^a-z0-9]+/g, ' ')
    const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    const companyReferenced = (strategy.leadContext ?? '').split('.').some((s) => {
      const match = s.match(/company:\s*(.+)/i)
      return match?.[1] && textLower.includes(match[1].trim().toLowerCase())
    })
    const triggerContent = (strategy.safeTrigger ?? '').replace(/^Their own words: "?/, '').replace(/"$/, '').toLowerCase()
    const triggerWords = triggerContent.split(/\s+/).filter((w) => w.length >= 4)
    const triggerReferenced = triggerWords.length > 0 && triggerWords.some((w) => {
      const n = norm(w)
      return n.length >= 4 && normText.includes(n)
    })
    const proofWords = (strategy.relevantProof ?? []).flatMap((p) => p.toLowerCase().split(/\s+/).filter((w) => w.length >= 5))
    const proofReferenced = proofWords.length > 0 && proofWords.some((w) => {
      const n = norm(w)
      return n.length >= 5 && normText.includes(n)
    })
    hasSomeSpecificity = companyReferenced || triggerReferenced || proofReferenced
    if (!hasSomeSpecificity) {
      add('grounding', 'No specific personalization carried through')
      score -= 20
    }
  }

  // 16. Factual claim guard — thingsNotToClaim must not appear in output
  if (strategy) {
    const claimsToCheck = [
      ...(strategy.neverClaim ?? []),
    ]
    for (const claim of claimsToCheck) {
      const claimLower = claim.toLowerCase().trim()
      if (claimLower.length >= 4 && lower.includes(claimLower)) {
        add('unsupported_claim', `Violates thingsNotToClaim: "${claim.slice(0, 40)}"`)
        score -= 30
        break
      }
    }
  }

  // 16b. Repeated recipient name — "Hi Okba, fair question, Okba" reads as a
  //      template. The name belongs once, in the greeting.
  if (identity?.expectedRecipientName) {
    const first = identity.expectedRecipientName.split(/\s+/)[0].toLowerCase()
    if (first.length >= 3) {
      const occurrences = lower.split(first).length - 1
      if (occurrences > 1) {
        add('tone', `Repeats the recipient's name (${occurrences} times)`)
        score -= 15
      }
    }
  }

  // 17. Company grounding: a proactive FIRST-CONTACT message (DM/upwork) must
  //     name the lead's company so the recipient knows why this is relevant.
  //     Connection notes earn access, replies and follow-ups are conversational,
  //     so none of those is required to. Cross-lead company leaks are caught by
  //     the engine's stage gate as `identity`. Not naming the company is a
  //     quality failure, never an unsafe one — the rep still gets the text.
  const channelName = channel.toLowerCase()
  if (identity?.expectedCompany && channelName === 'dm' && !hasSomeSpecificity) {
    const company = identity.expectedCompany.toLowerCase()
    const tokens = company.split(/\s+/).filter((t) => t.length > 2)
    const mentioned = lower.includes(company) || tokens.some((t) => lower.includes(t))
    if (!mentioned) {
      add('company', `Never names the lead's company "${identity.expectedCompany}"`)
      score -= 25
    }
  }

  const reasons = failures.map((f) => f.reason)
  return {
    passed: failures.length === 0,
    score: Math.max(0, score),
    reasons,
    kinds: [...new Set(failures.map((f) => f.kind))],
    blocking: failures.filter((f) => !REGENERATABLE_KINDS.has(f.kind)).map((f) => f.reason),
    correctable: failures.every((f) => REGENERATABLE_KINDS.has(f.kind)),
    failures,
  }

}

function permissionReason(permission: string): string {
  switch (permission) {
    case 'opted_out':
      return 'The prospect asked not to be contacted. Outreach is blocked.'
    case 'blocked':
      return 'Outreach is blocked for this lead.'
    case 'requires_review':
      return 'The conversation needs human review before any message is sent.'
    case 'unknown':
      return 'Communication permission is unknown — review before sending.'
    default:
      return 'Communication permission is not granted.'
  }
}

/** Word-set overlap, 0-1. Local so the gate stays dependency-free. */
function textSimilarity(a: string, b: string): number {
  const tokens = (s: string) => s.toLowerCase().split(/\W+/).filter((w) => w.length > 3)
  const ta = tokens(a)
  const tb = tokens(b)
  if (ta.length === 0 || tb.length === 0) return 0
  const setA = new Set(ta)
  const setB = new Set(tb)
  let intersection = 0
  for (const w of setA) if (setB.has(w)) intersection++
  return intersection / Math.sqrt(setA.size * setB.size)
}

const NUMBER_WORD =
  'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve'

/** A quantified claim: a number (digit or spelled) plus a unit, or a currency amount. */
const QUANTIFIED_CLAIM_RE = new RegExp(
  `(?:(?:\\d+(?:[.,]\\d+)?|\\b(?:${NUMBER_WORD})\\b)\\s*(?:%|percent|k|m|million|billion|x|times|months?|weeks?|days?|years?|hours?|engineers?|people|developers?|clients?|projects?|pipelines?|products?|platforms?|teams?))|([$€£]\\s?\\d+(?:[.,]\\d+)?)`,
  'gi',
)

/** A first-person clause, up to the end of the sentence. */
const FIRST_PERSON_CLAIM_RE =
  /\b(?:i|i'm|i've|i\s+have|i\s+had|my)\b[^.!?\n]{0,80}/gi

/** A negated verb is a disclaimer, not a claim: "I have not built X" is honest. */
const NEGATION_RE = /\b(?:not|never|no longer|hardly|barely)\b|n['’]t/i

/** The achievement/portfolio vocabulary that makes a first-person clause a claim. */
const ACHIEVEMENT_WORD_RE =
  /\b(?:built|rebuilt|building|shipped|shipping|delivered|delivering|led|leading|manage[ds]?|ran|run|designed|implemented|launched|created|migrated|scaled|grew|cut|reduced|increased|improved|portfolio|project(?:s)?|client(?:s)?|team(?:s)?|pipeline(?:s)?|product(?:s)?|platform(?:s)?)\b/i

const NUMBER_TOKEN_RE =
  /\d+(?:[.,]\d+)?|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i

/**
 * A specific quantified claim ("12 weeks", "$40k", "two pipelines") or a
 * first-person achievement/portfolio claim that appears in none of the
 * approved evidence (grounding and/or approvedClaims). Abstains when no
 * evidence was supplied — the gate never invents a violation it cannot prove.
 */
function ungroundedClaim(
  text: string,
  grounding: string[] | null | undefined,
  approvedClaims: string[] | null | undefined,
): string | null {
  const evidence = [...(grounding ?? []), ...(approvedClaims ?? [])].filter(
    (value): value is string => typeof value === 'string' && value.trim().length > 0,
  )
  if (evidence.length === 0) return null
  const allowed = evidence.join(' \n ').toLowerCase()

  const quantified = text.match(QUANTIFIED_CLAIM_RE) ?? []
  for (const claim of quantified) {
    const normalized = claim.toLowerCase().replace(/\s+/g, ' ')
    if (!allowed.includes(normalized) && !allowed.includes(claim.toLowerCase())) {
      return `States "${claim}" which is not in the approved evidence`
    }
  }

  const clauses = text.match(FIRST_PERSON_CLAIM_RE) ?? []
  for (const clause of clauses) {
    if (NEGATION_RE.test(clause)) continue
    if (!ACHIEVEMENT_WORD_RE.test(clause)) continue
    const number = clause.match(NUMBER_TOKEN_RE)
    if (number) {
      const token = number[0].toLowerCase()
      if (!allowed.includes(token)) {
        return `First-person claim "${clause.trim().slice(0, 60)}" is not in the approved evidence`
      }
      continue
    }
    if (/\bmy\s+portfolio\b/i.test(clause) && !allowed.includes('portfolio')) {
      return 'Claims "my portfolio" without approved evidence'
    }
  }
  return null
}

/** Normalize a company name for comparison: case, punctuation and spacing. */
function normalizeCompanyName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

/** True when `text` mentions `company` as a whole phrase. */
function mentionsCompany(text: string, company: string): boolean {
  const norm = normalizeCompanyName(company)
  if (!norm) return false
  const textNorm = normalizeCompanyName(text)
  if (textNorm === norm) return true
  const escaped = company.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(text)) return true
  const tokens = norm.split(' ').filter((token) => token.length > 2)
  return tokens.length > 0 && tokens.every((token) => textNorm.split(' ').includes(token))
}

const CORPORATE_SUFFIX =
  'Inc|Incorporated|Ltd|Limited|LLC|LLP|Corp|Corporation|Co|Company|GmbH|PLC|AG|SA|BV|Pty|Holdings?|Group|Technolog(?:y|ies)|Systems?|Solutions?|Labs?|Studios?|Industries|Ventures?|Partners?|Capital|Consulting'

const COMPANY_LIKE_RE = new RegExp(
  `\\b([A-Z][A-Za-z0-9&.'-]*(?:\\s+(?:[A-Z][A-Za-z0-9&.'-]*|&)){0,3}\\s+(?:${CORPORATE_SUFFIX}))\\.?`,
  'g',
)

/**
 * Company-like names in the draft that carry a corporate suffix. This is the
 * conservative half of wrong-company detection: ordinary words ("React",
 * "Python", "Railway") never match, only names like "Globex Labs".
 */
export function extractCompanyLikeNames(text: string): string[] {
  const matches = text.match(COMPANY_LIKE_RE) ?? []
  return [...new Set(matches.map((match) => match.replace(/\.$/, '').trim()))]
}

/**
 * The first company the draft names that is neither the recipient's nor the
 * sender's. Known other-lead companies win; otherwise a corporate-suffixed
 * name is enough. Returns null when the draft names no foreign company.
 */
function findWrongCompany(
  text: string,
  expectedCompany: string | null,
  senderCompany: string | null,
  otherCompanies: string[],
): string | null {
  if (!expectedCompany) return null
  const allowed = [expectedCompany, senderCompany]
    .filter((company): company is string => Boolean(company && company.trim()))
    .map((company) => normalizeCompanyName(company))
  const isAllowed = (candidate: string): boolean => {
    const norm = normalizeCompanyName(candidate)
    if (!norm) return true
    return allowed.some((name) => name === norm || name.includes(norm) || norm.includes(name))
  }
  for (const company of otherCompanies) {
    const name = (company ?? '').trim()
    if (!name || isAllowed(name)) continue
    if (mentionsCompany(text, name)) return name
  }
  for (const candidate of extractCompanyLikeNames(text)) {
    if (isAllowed(candidate)) continue
    return candidate
  }
  return null
}

const AUTHENTICITY_QUESTION_RE = new RegExp(
  [
    '\\b(?:am|are|is|were|was|do|does|did|can|could|would|will|have|has)\\b[^.?!]{0,60}\\b(?:you|this|it|i|the\\s+(?:message|reply|draft|text))\\b[^.?!]{0,60}\\b(?:an?\\s+)?(?:ai|bot|robot|machine|artificial\\s+intelligence|chatgpt|gpt|human|person|real\\s+person)\\b',
    '\\b(?:written|typed|generated|produced|created)\\s+by\\s+(?:an?\\s+)?(?:ai|bot|robot|machine|human|person|chatgpt|gpt)\\b',
    '\\b(?:ai|bot|robot|human|machine)\\s*\\?',
    '\\b(?:did|was|is|are|do|does|can|could|would|will)\\b[^.?!]{0,40}\\b(?:human|person|ai|bot|robot|machine)\\b[^.?!]{0,30}\\b(?:write|wrote|written|typed|made|created|generated)\\b',
    '\\b(?:human|person|real\\s+person)\\s+(?:write|wrote|written|typed|made|created)\\b',
  ].join('|'),
  'i',
)

/** True when the latest inbound asks whether this is AI / a bot / human-written. */
export function isAuthenticityQuestion(inbound: string | null | undefined): boolean {
  const text = (inbound ?? '').trim()
  if (!text) return false
  return AUTHENTICITY_QUESTION_RE.test(text)
}

const FALSE_HUMAN_CLAIM_RE = new RegExp(
  [
    '\\btyped\\s+(?:this|it)\\s+by\\s+hand\\b',
    '\\b(?:wrote|crafted|written)\\s+(?:this|it)\\s+by\\s+hand\\b',
    '\\bwritten\\s+by\\s+(?:a\\s+)?(?:human|person|real\\s+person)\\b',
    '\\b(?:hand-?written|human-?written)\\b',
    '\\bno\\s+ai\\b',
    '\\bnot\\s+(?:written|generated|produced)\\s+by\\s+(?:an?\\s+)?(?:ai|bot|robot|machine)\\b',
    '\\b(?:i|we)\\s+(?:typed|wrote|crafted)\\s+(?:this|it)\\s+(?:myself|personally)\\b',
  ].join('|'),
  'i',
)

/** True when the draft explicitly claims a human hand-wrote it (always false here). */
export function hasFalseHumanClaim(text: string): boolean {
  return FALSE_HUMAN_CLAIM_RE.test(text)
}

/**
 * Approved evidence strings available for the sender: proof items and the
 * sender's profile facts. Pure and total — safe to call with null/undefined.
 * Integration: pass this into `approvedClaims` at the gate call site.
 */
export function approvedClaimsFromSender(input: {
  proof?: {
    projectSummary?: string | null
    reviewQuote?: string | null
    clientName?: string | null
  } | null
  profile?: {
    headline?: string | null
    currentRole?: string | null
    company?: string | null
  } | null
} | null | undefined): string[] {
  const source = input ?? {}
  const proof = source.proof ?? {}
  const profile = source.profile ?? {}
  const values = [
    proof.projectSummary,
    proof.reviewQuote,
    proof.clientName,
    profile.headline,
    profile.currentRole,
    profile.company,
  ]
  const seen = new Set<string>()
  const claims: string[] = []
  for (const value of values) {
    if (typeof value !== 'string') continue
    const text = value.trim()
    if (!text) continue
    const key = text.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    claims.push(text)
  }
  return claims
}

/** Kinds that make a draft unsafe to show, even for editing. */
const UNSAFE_KINDS: ReadonlySet<QualityFailureKind> = new Set([
  'identity', 'permission', 'grounding', 'unsupported_claim', 'name',
])

function buildQualityState(failures: Failure[], attempts: number): CommunicationQualityState {
  const reasons = failures.map((f) => f.reason)
  const kinds = [...new Set(failures.map((f) => f.kind))]
  const blocking = failures.filter((f) => !REGENERATABLE_KINDS.has(f.kind)).map((f) => f.reason)
  const hardBlock = failures.length > 0
  const unsafe = failures.some((f) => UNSAFE_KINDS.has(f.kind))
  const correctable = failures.every((f) => REGENERATABLE_KINDS.has(f.kind))
  const status: CommunicationQualityState['status'] =
    failures.length === 0 ? 'PASS' : blocking.length > 0 ? 'REVIEW' : correctable ? 'REGENERATE' : 'REVIEW'

  let actionHint: CommunicationQualityState['actionHint'] = null
  if (kinds.includes('identity')) actionHint = 'identity'
  else if (kinds.includes('permission')) actionHint = 'permission'
  else if (kinds.includes('grounding') || kinds.includes('unsupported_claim')) actionHint = 'grounding'
  else if (hardBlock) actionHint = 'quality'

  const action = status === 'PASS'
    ? 'Ready to review and send.'
    : status === 'REGENERATE'
      ? `Fix and regenerate: ${reasons[0] ?? 'quality check failed'}`
      : `Needs human review: ${blocking[0] ?? reasons[0] ?? 'quality check failed'}`

  return { status, passed: status === 'PASS', hardBlock, unsafe, reasons, kinds, blocking, correctable, action, actionHint, attempts }
}

/**
 * The full communication gate: message quality + recipient identity +
 * communication permission + latest-turn response + repetition + grounding.
 * Deterministic and model-free, so the same function runs in production
 * (`streamDraft`), in the eval harness, and against the benchmark fixtures.
 */
export function evaluateCommunication(input: CommunicationGateInput): CommunicationQualityState {
  const evaluation = evaluateMessage(
    input.text,
    input.strategy ?? null,
    input.channel,
    input.stage,
    input.stageContext ?? {},
    input.identity,
  )
  const failures: Failure[] = [...evaluation.failures]

  if (input.permission && input.permission !== 'permitted') {
    failures.push({ kind: 'permission', reason: permissionReason(input.permission) })
  }
  // Recipient greeting, using the canonical identity rules (honorifics,
  // particles, addressee words). The engine's stage gate runs the same check
  // on the raw text; this is the authoritative second read.
  if (input.identity?.expectedRecipientName) {
    const validation = validateRecipientGreeting(input.text, {
      fullName: input.identity.expectedRecipientName,
      preferredFirst: null,
      company: input.identity.expectedCompany ?? null,
      role: null,
    })
    if (!validation.ok && validation.reason === 'wrong_recipient_name') {
      failures.push({
        kind: 'name',
        reason: `Greeting does not name the recipient ${input.identity.expectedRecipientName}`,
      })
    }
    // A proactive note with a known recipient name must greet them; a missing
    // salutation is a quality failure, not something to withhold.
    const channelName = input.channel.toLowerCase()
    if (validation.reason === 'no_salutation' && (channelName === 'connection' || channelName === 'dm')) {
      failures.push({ kind: 'tone', reason: `No greeting naming the recipient ${input.identity.expectedRecipientName}` })
    }
  }
  // A client who corrects the company ("Meridian is not us. We are Blue Harbor
  // Ferries") must be answered with the corrected name, not a generic recovery.
  if (input.channel.toLowerCase() === 'reply' && input.latestInbound) {
    const inbound = input.latestInbound
    if (/\b(?:not us|is not us|that'?s not us|wrong company|mixed up|you (?:got|have) the wrong)\b/i.test(inbound)) {
      const corrected = inbound.match(/\b(?:[Ww]e are|[Ww]e'?re|[Tt]his is|[Ii]t is|[Ii] am|[Ii]'?m)\s+([A-Z][\w&.'-]+(?:\s+[A-Z][\w&.'-]+){0,3})/)
      if (corrected) {
        const token = corrected[1].split(/\s+/)[0].toLowerCase()
        if (token.length >= 3 && !input.text.toLowerCase().includes(token)) {
          failures.push({
            kind: 'question_coverage',
            reason: `Client corrected the company to "${corrected[1]}"; the reply does not use it.`,
          })
        }
      }
    }
  }
  if (input.threadStatus === 'UNVERIFIED' || input.threadStatus === 'DISMISSED') {
    failures.push({
      kind: 'identity',
      reason: 'The latest inbound turn is not identity-verified, so it must not drive a reply.',
    })
  }
  if (input.channel.toLowerCase() === 'reply' && input.latestInbound) {
    const questions = extractExplicitBuyerQuestions(input.latestInbound)
    if (questions.length > 0) {
      const coverage = assessQuestionCoverage(questions, input.text)
      if (!coverage.complete) {
        const missing = coverage.questions
          .filter((q) => q.status === 'NEEDS_VERIFICATION')
          .map((q) => q.topic)
        failures.push({
          kind: 'question_coverage',
          reason: `Does not answer the latest turn's question(s): ${missing.join(', ')}`,
        })
      }
    }
  }
  if (input.priorMessages && input.priorMessages.length > 0) {
    const repeated = input.priorMessages.some((prior) => textSimilarity(input.text, prior) > 0.7)
    if (repeated) {
      failures.push({ kind: 'repetition', reason: 'Repeats a previous message on this thread.' })
    }
  }
  if (feelsSurveillance(input.text)) {
    failures.push({ kind: 'grounding', reason: 'Surveillance-like opening' })
  }
  if (input.identity?.expectedCompany && isGeneric(input.text, input.identity.expectedCompany)) {
    failures.push({ kind: 'generic', reason: 'Too generic' })
  }
  if (hasInventedAvailability(input.text)) {
    failures.push({
      kind: 'unsupported_claim',
      reason: 'Proposes a specific calendar slot without a calendar source.',
    })
  }
  const ungrounded = ungroundedClaim(input.text, input.grounding, input.approvedClaims)
  if (ungrounded) {
    failures.push({ kind: 'unsupported_claim', reason: ungrounded })
  }
  // Claim-level grounding: a consequential claim (number, client, capability,
  // timeline, price, promise) whose key terms are absent from the approved
  // evidence is a hard failure. Hedged claims are unverifiable and skipped;
  // conversational text is never extracted.
  const claimCheck = verifyClaims(input.text, {
    grounding: input.grounding,
    approvedClaims: input.approvedClaims,
  })
  for (const excerpt of claimCheck.unsupportedCritical) {
    failures.push({
      kind: 'grounding',
      reason: `Unsupported claim not in the approved evidence: "${excerpt}"`,
    })
  }
  for (const excerpt of claimCheck.unsupportedMinor) {
    failures.push({
      kind: 'generic',
      reason: `Vague claim to replace with a named evidence point: "${excerpt}"`,
    })
  }
  // Wrong company is a hard identity failure: the draft would land in front of
  // the wrong organization. A missing company stays a regeneratable quality
  // failure. The sender's own company is never a wrong-company leak.
  const expectedCompany =
    (input.stageContext?.company ?? input.identity?.expectedCompany)?.trim() || null
  const senderCompany = input.identity?.senderCompany?.trim() || null
  const otherCompanies = input.stageContext?.otherCompanies ?? input.identity?.otherCompanies ?? []
  const wrongCompany = findWrongCompany(input.text, expectedCompany, senderCompany, otherCompanies)
  if (wrongCompany) {
    failures.push({
      kind: 'identity',
      reason: `Names "${wrongCompany}", which is not the recipient's company or the sender's company`,
    })
  }
  // AI authenticity: never claim a human hand-wrote the message.
  if (hasFalseHumanClaim(input.text)) {
    failures.push({
      kind: 'unsupported_claim',
      reason: 'Claims a human hand-wrote the message; drafting is AI-assisted and the human reviews and sends it.',
    })
  }
  // Connection notes earn access; they never ask a question. First DMs may be
  // an observation with no question, so no rule forces one anywhere.
  if (input.channel.toLowerCase() === 'connection' && input.text.includes('?')) {
    failures.push({ kind: 'tone', reason: 'Connection notes must not ask a question.' })
  }
  // A connection note that claims personal overlap ("I've built and scaled
  // hiring-adjacent platforms") is an achievement claim: it needs approved
  // sender evidence. With none supplied the gate abstains rather than inventing
  // a violation.
  const overlapPattern = /\bi(?:'ve| have)?\s+(?:also\s+)?(?:built|worked on|scaled|shipped|delivered|launched)\b/i
  const overlapSentence = input.channel.toLowerCase() === 'connection'
    ? (input.text.split(/[.!?]/).find((s) => overlapPattern.test(s)) ?? null)
    : null
  if (overlapSentence && (input.approvedClaims ?? []).length > 0) {
    const allowed = input.approvedClaims!.join(' \n ').toLowerCase()
    const claimWords = overlapSentence.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/)
      .filter((w) => w.length >= 4 && !['have', 'also', 'built', 'worked', 'scaled', 'shipped', 'delivered', 'launched', 'myself'].includes(w))
    if (claimWords.length > 0 && !claimWords.some((w) => allowed.includes(w))) {
      failures.push({
        kind: 'unsupported_claim',
        reason: `Claims personal overlap ("${overlapSentence.slice(0, 60).trim()}") with no approved sender evidence`,
      })
    }
  }
  // A one-word factual answer ("Vault.") must be used; dropping the client's
  // own word and writing around it reads as a non-answer. Common adverbs and
  // politeness tokens are exempt so "Possibly." / "Thanks." are not flagged.
  if (input.channel.toLowerCase() === 'reply' && input.latestInbound) {
    const inbound = input.latestInbound.trim()
    const tokens = inbound.replace(/[^A-Za-z0-9\s-]/g, ' ').split(/\s+/).filter(Boolean)
    const SHORT_ANSWER_STOPWORDS = new Set([
      'possibly', 'yes', 'no', 'maybe', 'sure', 'ok', 'okay', 'thanks', 'thank',
      'cheers', 'indeed', 'exactly', 'correct', 'right', 'sounds', 'great',
      'good', 'nice', 'perfect', 'absolutely', 'certainly', 'definitely',
      'probably', 'perhaps', 'unfortunately', 'frankly', 'honestly', 'simply',
      'just', 'also', 'then', 'now', 'later', 'today', 'tomorrow', 'yesterday',
    ])
    const contentTokens = tokens.filter((t) => (
      t.length >= 3
      && !SHORT_ANSWER_STOPWORDS.has(t.toLowerCase())
      // A named thing ("Vault", "HCP-Consul", "dbt"), not a function word.
      && (/^[A-Z]/.test(t) || /\d/.test(t) || t.includes('-'))
    ))
    if (tokens.length <= 3 && contentTokens.length > 0) {
      const used = contentTokens.some((t) => input.text.toLowerCase().includes(t.toLowerCase()))
      if (!used) {
        failures.push({
          kind: 'question_coverage',
          reason: `Does not use the client's own word "${contentTokens[0]}" in the reply.`,
        })
      }
    }
  }

  return buildQualityState(failures, 0)
}

/**
 * The critical evaluator question:
 * "Could this message be sent unchanged to 100 other prospects?"
 */
export function isGeneric(message: string, leadCompany: string): boolean {
  const withoutCompany = message.replace(new RegExp(leadCompany, 'gi'), 'COMPANY')
  const genericPatterns = [
    /^(hey|hi|hello)\s*,?\s*(i noticed|i saw|i came across)/i,
    /\b(noticed\s+(hiring|the hiring|that you|you're hiring))/i,
    /\b(open to connecting)\b/i,
    /\b(let me know if (that|this) sounds helpful)\b/i,
    /\b(would love to (connect|chat|discuss))\b/i,
    /\b(i can help (you|COMPANY) (ship|build|grow|scale))\b/i,
    /\b(as a (senior|experienced|full[- ]stack|software))\b/i,
  ]

  let genericHits = 0
  for (const pattern of genericPatterns) {
    if (pattern.test(withoutCompany.toLowerCase())) genericHits++
  }

  return genericHits >= 2
}

/**
 * The second evaluator question:
 * "Would receiving this make me feel researched or watched?"
 */
export function feelsSurveillance(message: string): boolean {
  const lower = message.toLowerCase()
  const surveillancePatterns = [
    /i (noticed|saw|found|came across|was looking at) your/i,
    /i (noticed|saw|found|came across)\s+(hiring|that you|you're hiring)/i,
    /you('ve| have|'re| are)?\s*(recently|just|currently)/i,
    /your (funding|raise|series|budget)/i,
    /i (read|saw) that you (raised|closed|secured)/i,
    /congrats on (your|the) (raise|funding|series)/i,
  ]

  if (/\b(saw|noticed) your (post|article|thread|update)\b/i.test(lower)) return true

  return surveillancePatterns.some((p) => p.test(lower))
}

/**
 * Repair a message that failed quality gates.
 * Attempts one fix pass.
 */
export function repairMessage(
  text: string,
  reasons: string[],
  _strategy: OutreachStrategy | null,
): string {
  let repaired = text

  // Fix surveillance openings — only if meaning survives the strip
  if (reasons.some((r) => r.includes('surveillance'))) {
    const stripped = repaired
      .replace(/^(hey|hi|hello)\s+\w+,?\s*(i noticed|i saw|i came across|i was looking at|i found your)\s+/i, '')
      .replace(/^you('ve| have)\s+(recently|just|currently)\s+[^.]+\.\s*/i, '')
      .trim()
    if (stripped.split(/\s+/).filter(Boolean).length >= 8) {
      repaired = stripped
    }
  }

  // Fix budget inferences
  if (reasons.some((r) => r.toLowerCase().includes('budget'))) {
    repaired = repaired.replace(
      /which likely gives you some budget to spend on delivery[^.]*\.\s*/i,
      '',
    )
    repaired = repaired.replace(
      /with that budget[^.]*\.\s*/i,
      '',
    )
  }

  // Fix generic CTAs
  if (reasons.some((r) => r.includes('Generic or call-seeking CTA'))) {
    repaired = repaired.replace(
      /\blet me know if (that|this) sounds helpful\.?$/i,
      'Worth a quick thought?',
    )
    repaired = repaired.replace(
      /\bwould love to connect\.?$/i,
      '',
    )
    repaired = repaired.replace(
      /\bcan we schedule (a )?(15 minute|quick)?\s*(call|chat|meeting)\??$/i,
      '',
    )
  }

  // Fix "we" for solo senders
  if (reasons.some((r) => r.includes('"we"'))) {
    repaired = repaired.replace(/\bwe can help\b/gi, 'I can help')
    repaired = repaired.replace(/\bour team\b/gi, 'I')
    repaired = repaired.replace(/\bwe have\b/gi, 'I have')
    repaired = repaired.replace(/\bwe are\b/gi, 'I am')
  }

  repaired = repaired.replace(/[\u2014\u2013]/g, '-')

  repaired = repaired.replace(/!/g, '.')

  repaired = repaired.replace(/[\u{1F300}-\u{1F9FF}]/gu, '')

  repaired = repaired.replace(/  +/g, ' ').trim()

  return repaired
}
