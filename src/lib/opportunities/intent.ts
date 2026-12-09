/**
 * Deterministic signal intent — no model call, no fabricated demand.
 *
 * A job posting, announcement or company update is sorted into exactly one of
 * four buckets so the dossier never has to guess:
 *
 *   - purchasing_intent      the source is asking to buy / select a vendor
 *   - hiring                 the source is recruiting staff (intelligence)
 *   - strategic_hypothesis   growth, funding, launch — useful, not a buyer ask
 *   - partner_channel        the source wants a channel/agency/refinery partner
 *
 * The board kind is prior context, not proof: `ats`/`feed` rows are job posts
 * by construction, so they stay `hiring` unless the TITLE itself is an explicit
 * sourcing request. That is what keeps a procurement job ad ("Senior
 * Procurement Specialist") from being read as an RFP. Purchasing demand is only
 * recorded when a concrete matched phrase exists (`reasons`).
 *
 * Demand rules are first-person-scoped: funding/launch announcements
 * ("we raised $40M to rebuild our platform"), vendor guides ("choosing a new
 * ERP vendor"), role hires ("hiring a content studio manager") and third-party
 * customer stories never become `purchasing_intent`.
 *
 * Scoring is keyword + context only. Two runs over the same text always produce
 * the same answer.
 */

export type IntentLabel = 'purchasing_intent' | 'hiring' | 'strategic_hypothesis' | 'partner_channel'

/**
 * Labels that carry commercial demand: a purchasing ask or a channel/agency
 * partnership. Hiring and strategic news are intelligence, not a qualified
 * opportunity, so they never count toward qualified yield.
 */
export function isQualifiedIntent(label: IntentLabel | string | null | undefined): boolean {
  return label === 'purchasing_intent' || label === 'partner_channel'
}

export interface SignalIntentInput {
  title?: string | null
  body?: string | null
  company?: string | null
  /** job_sources.kind when known; `ats`/`feed` lean hiring, `rss` leans strategic, `upwork` is a buyer marketplace. */
  sourceKind?: string | null
  employmentType?: string | null
}

export interface IntentClassification {
  classification: IntentLabel
  /** Winning bucket's raw weighted score (bounded by the rule set). */
  score: number
  purchaseScore: number
  hiringScore: number
  strategicScore: number
  partnerScore: number
  /** True when the text reads like a paid role rather than a buying organisation. */
  employmentSignal: boolean
  /** At most MAX_REASONS deterministic evidence snippets. Non-empty for purchasing_intent. */
  reasons: string[]
}

interface KeywordRule {
  pattern: RegExp
  weight: 1 | 2 | 3
  reason: string
}

const MAX_REASONS = 4

// Buyer language that survives job-board noise: formal sourcing, engaging a
// provider, an approved budget, an explicit product-change scope, or a stated
// capacity gap. Each rule is first-person-scoped so company news ("we raised
// $40M to build our platform"), vendor guides ("choosing a new ERP vendor") and
// role hires ("hiring a content studio manager") never read as demand.
const PURCHASING_STRONG: readonly KeywordRule[] = [
  { pattern: /\brf[pq]\b/i, weight: 3, reason: 'formal sourcing (RFP/RFQ)' },
  { pattern: /\brfi\b/i, weight: 3, reason: 'formal sourcing (RFI)' },
  { pattern: /\brequest for (?:proposal|quotation|information|tender|bids?)\b/i, weight: 3, reason: 'formal sourcing request' },
  // First-person + sourcing verb + provider noun. "Choosing a new ERP vendor"
  // (a guide) has no poster, so it is not demand.
  { pattern: /\b(?:we['’]?re|we\s+are|we|i\s+am|i|us|our)\b[^.\n]{0,80}\b(?:looking for|seeking|searching for|want to|need to|needs?|evaluating|selecting|choosing)\b[^.\n]{0,80}\b(?:vendor|agency|agencies|partner|provider|supplier|consultants?|firm|studio|development team|engineering team|software house|external team)\b/i, weight: 3, reason: 'explicitly seeking a service provider' },
  // "Hiring a content studio manager" is a role, not engaging a studio. The
  // lookahead drops a provider noun immediately followed by a role title.
  { pattern: /\b(?:hire|hiring|engage|contracting with|outsource|outsourcing|partner(?:ing)? with)\b[^.\n]{0,60}\b(?:an?|the)?\s*(?:agency|vendor|partner|provider|supplier|consultants?|studio|development team|software house|firm)(?![^.\n]{0,30}\b(?:manager|director|lead|head of|specialist|coordinator|officer|executive|assistant|associate|recruiter|designer|engineer|developer|analyst|marketer)\b)/i, weight: 3, reason: 'asks to engage a provider' },
  { pattern: /\bpurchase order\b/i, weight: 3, reason: 'purchase order' },
  { pattern: /\b(?:book|schedule) a demo\b/i, weight: 3, reason: 'requests a demo' },
  { pattern: /\bstart (?:a )?(?:free )?trial\b/i, weight: 3, reason: 'asks to start a trial' },
  { pattern: /\bproof.of.concept\b|\b(?:need|needs|seeking|looking for|request(?:ing)?|want|start|starting|run(?:ning)?)\b[^.\n]{0,40}\bpoc\b|\bpoc\b[^.\n]{0,40}\b(?:request|needed|required|engagement|project|proposal)\b/i, weight: 3, reason: 'proof-of-concept request' },
  { pattern: /\bbudget\b[^.\n]{0,60}\b(?:approved|allocated|available|confirmed|committed|set aside)\b/i, weight: 3, reason: 'approved budget' },
  { pattern: /\b(?:approved|allocated|available|confirmed|committed|set aside)\b[^.\n]{0,40}\bbudget\b/i, weight: 3, reason: 'approved budget' },
  // A stated capacity gap is demand in its own right ("our backlog is growing,
  // we need a software house"), independent of the provider wording.
  { pattern: /\b(?:can'?t keep up|understaffed|backlog is (?:growing|killing)|need more (?:engineers|developers|capacity)|overwhelming demand)\b/i, weight: 3, reason: 'states a capacity gap' },
  // Change/outsourcing scope ("we rebuild our checkout", "replatform our stack").
  // First-person + change verb + owned asset; funding announcements reuse the
  // change verb, so the announcement guard below still removes them.
  { pattern: /\b(?:we|our|us|i|need to|needs?|looking to|want to|planning to|seeking|evaluating|selecting)\b[^.\n]{0,100}\b(?:rebuild|replatform\w*|migrat\w+|integrat\w+)\b[^.\n]{0,80}\b(?:an?|the)?\s*(?:app|application|platform|website|product|system|tool|marketplace|checkout|dashboard|api|integration)\b/i, weight: 3, reason: 'states a product change scope' },
  // Net-new build scope only counts with an explicit need/sourcing verb BEFORE
  // the build verb: "we need to build a checkout" is demand, "we build internal
  // tools" is a self-description and "we raised $40M to build our platform" is
  // a funding announcement.
  { pattern: /\b(?:need to|needs? to|looking to|want to|planning to|seeking|evaluating|selecting|hire|hiring|engage|outsource|outsourcing)\b[^.\n]{0,100}\b(?:build|develop|create|launch)\b[^.\n]{0,80}\b(?:an?|the)?\s*(?:app|application|platform|website|product|system|tool|marketplace|checkout|dashboard|api|integration)\b/i, weight: 3, reason: 'states a product build scope' },
  { pattern: /\b(?:rebuild|replatform\w*|migrat\w+|integrat\w+)\b[^.\n]{0,40}\b(?:our|we)\b/i, weight: 3, reason: 'states a product change scope' },
]

/** Funding/launch language: an announcement, not a request to buy. */
const ANNOUNCEMENT =
  /\b(?:rais(?:e|ed|es|ing)|funding|series [a-z]|seed round|investment|pre-seed)\b/i

const PURCHASING_MODERATE: readonly KeywordRule[] = [
  { pattern: /\bpricing\b/i, weight: 1, reason: 'asks about pricing' },
  { pattern: /\b(?:get|request) a quote\b/i, weight: 2, reason: 'asks for a quote' },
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
  { pattern: /\bapply\s+(?:now|today|here)\b/i, weight: 2, reason: 'apply call-to-action' },
  { pattern: /\b(?:job|position|opening|vacancy)\b/i, weight: 2, reason: 'job/position wording' },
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

const PARTNER: readonly KeywordRule[] = [
  // "Become a channel partner" / "find an integration partner". Bare "our
  // agency partners" is a roster in a job ad, not a partner programme, so
  // `our` is not a subject here — the programme rules below own that wording.
  { pattern: /\b(?:become|join|find|looking for|seeking)\b[^.\n]{0,40}\b(?:a\s+)?(?:channel\s+|integration\s+|technology\s+|agency\s+|referral\s+|affiliate\s+)?partners?\b/i, weight: 3, reason: 'partner programme call' },
  { pattern: /\bpartner(?:ship)?\s+(?:program|programme)\b/i, weight: 3, reason: 'partner programme' },
  { pattern: /\bchannel partners?\b|\bresellers?\b/i, weight: 3, reason: 'channel/reseller partner' },
  { pattern: /\b(?:referral|affiliate|co-marketing|co-branding)\b/i, weight: 2, reason: 'referral/affiliate channel' },
]

/** Title words that mark a paid role, not a buying request. */
const ROLE_TITLE = /\b(?:engineer|developer|designer|architect|manager|management|director|head of|lead|staff|principal|analyst|consultant|specialists?|executives?|recruiter|coordinator|administrator|assistants?|accountants?|marketers?|sales|copywriter|editor|producer|scientists?|intern|werkstudent|working student|officer|representative|associate)\b/i

/** Title-level sourcing language. Used only to rescue a board row whose headline is a buyer request. */
const TITLE_BUYER =
  /(?:\brf[pq]\b|\brfi\b|request for (?:proposal|quotation|information)|(?:looking for|seeking)\b[^\n]{0,60}(?:vendor|agency|partner|provider|supplier|studio|development team)|(?:we|our)\b[^\n]{0,60}(?:rebuild|build|develop|migrate|integrate|replatform)\b[^\n]{0,60}(?:app|platform|website|product|marketplace|checkout|api))/i

const EMPLOYMENT_TYPE =
  /\b(?:full[- ]time|part[- ]time|permanent|temporary|fixed[- ]term|contract|intern(?:ship)?|working student|vollzeit|teilzeit)\b/i

/** Headline-level scope: "Rebuild checkout and payments" (subject implied). */
const TITLE_SCOPE =
  /^(?:rebuild|build|develop|create|migrate|integrate|replatform|launch)\b[^\n]{0,80}\b(?:an?|the)?\s*(?:app|application|platform|website|product|system|tool|marketplace|checkout|dashboard|api|integration)\b/i

/**
 * Buyer-marketplace demand ("Need a React developer…", "Looking for a Shopify
 * expert"). Scoped to Upwork rows so third-party customer stories in an RSS feed
 * ("Sierra uses Codex to build…") are never read as our demand.
 */
const MARKETPLACE_DEMAND =
  /\b(?:need|needed|looking|look for|hire|hiring|seeking|want|must)\b[^.\n]{0,80}\b(?:developer|engineer|designer|shopify|wordpress|app|website|web\s+app|platform|api|integration|marketplace|agency|team|studio|expert|consultant)\b/i

const JOB_BOARD_KINDS = new Set(['ats', 'feed'])

interface RuleMatch {
  weight: number
  reason: string
  snippet: string
  order: number
}

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, 60)
}

function scoreRules(text: string, rules: readonly KeywordRule[]): { score: number; matches: RuleMatch[] } {
  let score = 0
  const matches: RuleMatch[] = []
  rules.forEach((rule, order) => {
    const found = text.match(rule.pattern)
    if (!found) return
    score += rule.weight
    matches.push({ weight: rule.weight, reason: rule.reason, snippet: collapse(found[0]), order })
  })
  return { score, matches }
}

function mergeReasons(groups: readonly RuleMatch[][]): string[] {
  // Strongest evidence first; a stable sort keeps rule order on ties. Every
  // reason carries the exact matched text, so a label can never be bare.
  const merged = groups.flat()
  merged.sort((a, b) => b.weight - a.weight || a.order - b.order)
  return [...new Set(merged.map((item) => `${item.reason}: "${item.snippet}"`))].slice(0, MAX_REASONS)
}

/**
 * Classify a signal. Pure and deterministic; the caller stores the result in
 * the dossier's `intent` / `intent_reasons` columns.
 */
export function classifySignalIntent(input: SignalIntentInput): IntentClassification {
  const title = (input.title ?? '').trim()
  const body = (input.body ?? '').trim()
  const text = `${title}\n${body}`.trim()
  const kind = (input.sourceKind ?? '').toLowerCase()

  const titleScope: RuleMatch | null = TITLE_SCOPE.test(title)
    ? { weight: 3, reason: 'title states a product build scope', snippet: collapse(title), order: 0 }
    : null

  const purchase = scoreRules(text, [...PURCHASING_STRONG, ...PURCHASING_MODERATE])
  const strongPurchase = scoreRules(text, PURCHASING_STRONG)
  if (titleScope) {
    purchase.score += titleScope.weight
    purchase.matches.push(titleScope)
    strongPurchase.score += titleScope.weight
    strongPurchase.matches.push(titleScope)
  }
  const hiring = scoreRules(text, [...HIRING_STRONG, ...HIRING_MODERATE])
  const strategic = scoreRules(text, STRATEGIC)
  const partner = scoreRules(text, PARTNER)

  if (kind === 'upwork') {
    const found = text.match(MARKETPLACE_DEMAND)
    if (found) {
      const match: RuleMatch = { weight: 3, reason: 'service buyer request', snippet: collapse(found[0]), order: 0 }
      purchase.score += match.weight
      purchase.matches.push(match)
      strongPurchase.score += match.weight
      strongPurchase.matches.push(match)
    }
  }

  // Funding/launch copy ("we raised $40M to rebuild our platform") is company
  // news, not a request to buy. Drop the build/change evidence it would borrow;
  // a headline imperative ("Rebuild checkout") keeps its own evidence.
  if (ANNOUNCEMENT.test(text)) {
    const isBuildScope = (reason: string) =>
      reason === 'states a product build scope' || reason === 'states a product change scope'
    strongPurchase.matches = strongPurchase.matches.filter((match) => !isBuildScope(match.reason))
    strongPurchase.score = strongPurchase.matches.reduce((sum, match) => sum + match.weight, 0)
    purchase.matches = purchase.matches.filter((match) => !isBuildScope(match.reason))
    purchase.score = purchase.matches.reduce((sum, match) => sum + match.weight, 0)
  }

  const jobBoard = JOB_BOARD_KINDS.has(kind)
  const buyerMarketplace = kind === 'upwork'
  const roleLikeTitle = ROLE_TITLE.test(title)
  const employmentText = EMPLOYMENT_TYPE.test(`${input.employmentType ?? ''}\n${body}`)
  const employmentSignal = jobBoard || employmentText || roleLikeTitle || hiring.score >= 2

  const titleBuyer = TITLE_BUYER.test(title) && !roleLikeTitle
  const hasStrongBuyerEvidence = strongPurchase.matches.length > 0

  let order = 0
  for (const group of [purchase.matches, hiring.matches, strategic.matches, partner.matches]) {
    for (const match of group) match.order = order++
  }

  let classification: IntentLabel
  if (buyerMarketplace) {
    // Upwork rows are service buyers by construction; still honour an obvious
    // recruiting post or partner programme rather than forcing a purchase.
    classification =
      hasStrongBuyerEvidence || titleBuyer
        ? 'purchasing_intent'
        : partner.score >= 3
          ? 'partner_channel'
          : hiring.score >= 2
            ? 'hiring'
            : purchase.score > 0
              ? 'purchasing_intent'
              : 'strategic_hypothesis'
  } else if (jobBoard) {
    // A job-board listing is employment intelligence unless its own headline
    // asks to buy something. Vendor/procurement wording inside a job ad is
    // duties, not demand.
    classification =
      titleBuyer && hasStrongBuyerEvidence
        ? 'purchasing_intent'
        : partner.score >= 3 && !roleLikeTitle
          ? 'partner_channel'
          : 'hiring'
  } else if (hasStrongBuyerEvidence) {
    classification = 'purchasing_intent'
  } else if (partner.score >= 3) {
    classification = 'partner_channel'
  } else if (hiring.score >= 2 && !titleBuyer) {
    classification = 'hiring'
  } else if (employmentSignal) {
    // Employment-type wording without buyer evidence is hiring intelligence,
    // not a strategic hypothesis.
    classification = 'hiring'
  } else {
    classification = 'strategic_hypothesis'
  }

  const score = Math.max(purchase.score, hiring.score, strategic.score, partner.score)
  const matches = mergeReasons([purchase.matches, hiring.matches, strategic.matches, partner.matches])
  // Structural context is recorded even when no keyword matched, so a label is
  // never unexplained. Purchasing demand still requires matched evidence.
  const reasons =
    matches.length > 0
      ? matches
      : [
          jobBoard
            ? `job board listing (${kind})`
            : buyerMarketplace
              ? 'buyer marketplace listing'
              : employmentText
                ? 'employment-type wording'
                : roleLikeTitle
                  ? 'role-like title'
                  : 'no explicit buyer language',
        ]
  return {
    classification,
    score,
    purchaseScore: purchase.score,
    hiringScore: hiring.score,
    strategicScore: strategic.score,
    partnerScore: partner.score,
    employmentSignal,
    reasons,
  }
}
