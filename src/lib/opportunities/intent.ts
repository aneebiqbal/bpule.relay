/**
 * Deterministic signal intent — no model call.
 *
 * A job posting, announcement or company update is sorted into exactly one of
 * three buckets so the dossier never has to guess:
 *
 *   - purchasing_intent      the source is asking to buy / select a vendor
 *   - hiring                 the source is recruiting staff
 *   - strategic_hypothesis   growth, funding, launch, partnership — useful but
 *                            not yet a buyer request
 *
 * Scoring is keyword + context only, with bounded rules and a bounded reason
 * list. Two runs over the same text always produce the same answer.
 */

export type IntentLabel = 'purchasing_intent' | 'hiring' | 'strategic_hypothesis'

export interface SignalIntentInput {
  title?: string | null
  body?: string | null
  company?: string | null
  /** job_sources.kind when known; `ats`/`feed` lean hiring, `rss` leans strategic. */
  sourceKind?: string | null
}

export interface IntentClassification {
  classification: IntentLabel
  /** Winning bucket's raw weighted score (bounded by the rule set). */
  score: number
  purchaseScore: number
  hiringScore: number
  strategicScore: number
  /** At most MAX_REASONS deterministic evidence snippets. */
  reasons: string[]
}

interface KeywordRule {
  pattern: RegExp
  weight: 1 | 2 | 3
  reason: string
}

const MAX_REASONS = 4

// Strong buyer language beats any job-board noise.
const PURCHASING_STRONG: readonly KeywordRule[] = [
  { pattern: /\brf[pq]\b/i, weight: 3, reason: 'request for proposal/quote' },
  { pattern: /\brfi\b/i, weight: 3, reason: 'request for information' },
  { pattern: /\b(?:request|seeking|inviting|accepting)\s+(?:a\s+)?(?:proposal|proposals|quote|quotes|tender|bids?)\b/i, weight: 3, reason: 'formal sourcing request' },
  { pattern: /\b(?:looking for|seeking|want)\s+(?:a\s+)?vendor\b/i, weight: 3, reason: 'explicitly seeking a vendor' },
  { pattern: /\bwe['’]?re\s+(?:buying|looking to buy|purchasing)\b/i, weight: 3, reason: 'states an active purchase' },
  { pattern: /\bpurchase order\b/i, weight: 3, reason: 'purchase order' },
  { pattern: /\b(?:book|schedule|request)\s+a\s+demo\b/i, weight: 3, reason: 'requests a demo' },
  { pattern: /\bstart\s+(?:a\s+)?(?:free\s+)?trial\b/i, weight: 3, reason: 'asks to start a trial' },
  { pattern: /\bproof of concept\b|\bpoc\b/i, weight: 3, reason: 'proof-of-concept request' },
]

const PURCHASING_MODERATE: readonly KeywordRule[] = [
  { pattern: /\bpricing\b/i, weight: 1, reason: 'asks about pricing' },
  { pattern: /\bget a quote\b|\brequest a quote\b/i, weight: 2, reason: 'asks for a quote' },
  { pattern: /\bvendors?\b/i, weight: 1, reason: 'names a vendor need' },
  { pattern: /\bsuppliers?\b/i, weight: 1, reason: 'names a supplier need' },
  { pattern: /\bbuyers?\b/i, weight: 1, reason: 'buyer context' },
  { pattern: /\bonboard(?:ing)?\s+(?:a\s+)?(?:tool|platform|system|software)\b/i, weight: 2, reason: 'tool onboarding intent' },
]

const HIRING_STRONG: readonly KeywordRule[] = [
  { pattern: /\bhiring manager\b/i, weight: 3, reason: 'hiring manager named' },
  { pattern: /\b(?:we['’]?re|we are)\s+hiring\b/i, weight: 3, reason: 'explicit “we are hiring”' },
  { pattern: /\bnow hiring\b/i, weight: 3, reason: 'explicit “now hiring”' },
  { pattern: /\bjoin our team\b/i, weight: 3, reason: 'join-the-team call' },
  { pattern: /\b(?:job|position|opening|vacancy)\b/i, weight: 2, reason: 'job/position wording' },
  { pattern: /\bapply\s+(?:now|today|here)\b/i, weight: 2, reason: 'apply call-to-action' },
  { pattern: /\b(?:full[- ]time|part[- ]time|permanent)\b[^\n.]*\b(?:role|position|opportunity)\b/i, weight: 2, reason: 'employment-type role' },
  { pattern: /\b(?:senior|lead|staff|principal|head of)\b[^\n.]*\b(?:engineer|developer|designer|manager|marketer|sales|analyst|accountant)\b/i, weight: 2, reason: 'senior role title' },
  { pattern: /\brecruit(?:er|ing|ment)\b/i, weight: 2, reason: 'recruiting context' },
]

const HIRING_MODERATE: readonly KeywordRule[] = [
  { pattern: /\bsalary\b|\bequity\b|\bbenefits\b/i, weight: 1, reason: 'compensation wording' },
  { pattern: /\binterview(?:ing)?\b/i, weight: 1, reason: 'interview process' },
  { pattern: /\bresponsibilities\b/i, weight: 1, reason: 'role responsibilities' },
]

const STRATEGIC: readonly KeywordRule[] = [
  { pattern: /\brais(?:e|ed|es|ing)\b[^\n.]*\b(?:funding|million|billion|series [a-z]|\$)/i, weight: 3, reason: 'funding round' },
  { pattern: /\bseries [a-z]\b|\bseed round\b/i, weight: 2, reason: 'venture round' },
  { pattern: /\bacqui(?:re|red|res|ring|sition)\b/i, weight: 2, reason: 'acquisition' },
  { pattern: /\bpartnership\b/i, weight: 2, reason: 'partnership' },
  { pattern: /\bannounc(?:e|es|ed|ing|ement)\b/i, weight: 2, reason: 'company announcement' },
  { pattern: /\bipo\b/i, weight: 2, reason: 'IPO' },
  { pattern: /\bnew\s+(?:office|hq|headquarters|hub)\b/i, weight: 2, reason: 'new location' },
  { pattern: /\blaunche(?:s|d|ing)?\b/i, weight: 1, reason: 'launch activity' },
  { pattern: /\bexpan(?:d|ds|ding|sion)\b/i, weight: 1, reason: 'expansion' },
  { pattern: /\bmilestone\b/i, weight: 1, reason: 'milestone' },
  { pattern: /\bgrowth\b/i, weight: 1, reason: 'growth signal' },
  { pattern: /\badoption\b/i, weight: 1, reason: 'technology adoption' },
]

interface RuleMatch {
  weight: number
  reason: string
  order: number
}

function scoreRules(text: string, rules: readonly KeywordRule[]): { score: number; matches: RuleMatch[] } {
  let score = 0
  const matches: RuleMatch[] = []
  rules.forEach((rule, order) => {
    if (!rule.pattern.test(text)) return
    score += rule.weight
    matches.push({ weight: rule.weight, reason: rule.reason, order })
  })
  return { score, matches }
}

function mergeReasons(groups: readonly RuleMatch[][]): string[] {
  // Strongest evidence first; a stable sort keeps rule order on ties.
  const merged = groups.flat()
  merged.sort((a, b) => b.weight - a.weight || a.order - b.order)
  return [...new Set(merged.map((item) => item.reason))].slice(0, MAX_REASONS)
}

/**
 * Classify a signal. Pure and deterministic; the caller stores the result in
 * the dossier's signals/evidence metadata.
 */
export function classifySignalIntent(input: SignalIntentInput): IntentClassification {
  const text = `${input.title ?? ''}\n${input.body ?? ''}`.trim()
  const kind = (input.sourceKind ?? '').toLowerCase()

  const purchase = scoreRules(text, [...PURCHASING_STRONG, ...PURCHASING_MODERATE])
  const hiring = scoreRules(text, [...HIRING_STRONG, ...HIRING_MODERATE])
  const strategic = scoreRules(text, STRATEGIC)
  // A global order tiebreak across groups: strong purchasing, then hiring, then
  // strategic. Deterministic even when two rules share a weight.
  let order = 0
  for (const group of [purchase.matches, hiring.matches, strategic.matches]) {
    for (const match of group) match.order = order++
  }

  // Board type is prior context, not proof: a feed defaults to hiring and an
  // announcement feed to strategic only when the text itself is silent.
  if (kind === 'ats' || kind === 'feed') hiring.score += 2
  else if (kind === 'rss') strategic.score += 2

  const fallback: IntentLabel =
    kind === 'ats' || kind === 'feed' ? 'hiring' : 'strategic_hypothesis'

  let classification: IntentLabel = fallback
  if (purchase.score >= 3 && purchase.score >= hiring.score) classification = 'purchasing_intent'
  else if (hiring.score >= 2 && hiring.score >= purchase.score) classification = 'hiring'
  else if (strategic.score >= 2) classification = 'strategic_hypothesis'

  const score = Math.max(purchase.score, hiring.score, strategic.score)
  return {
    classification,
    score,
    purchaseScore: purchase.score,
    hiringScore: hiring.score,
    strategicScore: strategic.score,
    reasons: mergeReasons([purchase.matches, hiring.matches, strategic.matches]),
  }
}
