/**
 * Evidence grounding — pure, browser-safe.
 *
 * `checkEvidence` gives a per-claim verdict against approved persona facts and
 * source provenance. `detectInventedClaims` flags firsthand stories, achievements
 * and metrics that the approved facts do not contain. Neither function ever
 * asserts a claim is true; they only report what the evidence supports.
 */
import {
  contentTokens,
  extractMetricClaims,
  hasMetricAnchor,
  splitSentences,
  type MetricClaim,
} from '../intelligence/v2/post-quality'

export interface ApprovedFact {
  text: string
  source?: string
  provenance?: 'self_reported' | 'measured' | 'cited' | 'unknown'
}

export type ApprovedFacts = readonly (ApprovedFact | string)[]

export interface EditorialEvidence {
  facts?: ApprovedFacts
  sources?: readonly string[]
  persona?: string
}

export type ClaimVerdict = 'supported' | 'unsupported' | 'needs-citation'

export interface ClaimCheck {
  sentence: string
  claim: string
  verdict: ClaimVerdict
  matchedFact?: string
  reason: string
}

export interface EvidenceReport {
  claims: ClaimCheck[]
  supported: number
  unsupported: number
  needsCitation: number
}

const FIRSTHAND_OUTCOME =
  /\b(I|we|my team|our team)\s+(?:\w+\s+){0,3}?(built|rebuilt|shipped|launched|cut|reduced|increased|grew|improved|delivered|led|created|designed|rewrote|migrated|deployed|fixed|saved|generated|reached|doubled|tripled|hit|learned|scaled|automated|eliminated|removed|introduced|started|killed|spent|ran|closed|wrote|filled|published|negotiated|reported|targeted|produced|carried|compounded|renewed|approved|asked|changed|replaced|kept|sourced|lifted|dropped|held)\b/i

const ACHIEVEMENT =
  /\b(I|we|my team|our team)\s+(?:\w+\s+){0,3}?(grew|doubled|tripled|hit|reached|exceeded|became|turned|closed|won|delivered|shipped|launched|scaled)\b/i

/**
 * A client story is a specific engagement ("a client came to us with…",
 * "their onboarding took…"). It is a factual claim even without a number, so
 * it needs the same evidence check as a firsthand story.
 */
const CLIENT_STORY =
  /\b(?:a|an|one|this|that)\s+(?:client|customer)\b[^.]*\b(?:came|had|was|needed|asked|told|wanted|ran|showed|brought|reported|said)\b|\b(?:client|customer)\s+(?:came|had|was|needed|asked|told|wanted|ran|showed|brought|reported|said)\b/i

const NUMBER_WORDS: Record<string, string> = {
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6',
  seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12',
  dozen: '12', a: '1', an: '1',
}

export function normalizeMetricValue(value: string): string {
  const lower = value.toLowerCase().trim()
  return NUMBER_WORDS[lower] ?? lower.replace(/,/g, '')
}

function factKey(claim: MetricClaim): string {
  return `${normalizeMetricValue(claim.value)}${claim.unit ? ` ${claim.unit}` : ''}`
}

interface FactIndex {
  keys: Set<string>
  keyFacts: Map<string, string>
  sources: string[]
  tokenSets: Array<Set<string>>
  facts: ApprovedFact[]
}

function indexFacts(facts: ApprovedFacts | undefined): FactIndex {
  const keys = new Set<string>()
  const keyFacts = new Map<string, string>()
  const sources: string[] = []
  const tokenSets: Array<Set<string>> = []
  const list: ApprovedFact[] = []
  for (const entry of facts ?? []) {
    const fact = typeof entry === 'string' ? { text: entry } : entry
    list.push(fact)
    for (const claim of extractMetricClaims(fact.text)) {
      const key = factKey(claim)
      keys.add(key)
      if (!keyFacts.has(key)) keyFacts.set(key, fact.text)
    }
    if (fact.source) sources.push(fact.source.toLowerCase())
    tokenSets.push(new Set(contentTokens(fact.text)))
  }
  return { keys, keyFacts, sources, tokenSets, facts: list }
}

function findMatchedFact(sentence: string, index: FactIndex): ApprovedFact | undefined {
  const tokens = new Set(contentTokens(sentence))
  if (tokens.size === 0) return undefined
  let best: ApprovedFact | undefined
  let bestScore = 0
  for (let i = 0; i < index.facts.length; i++) {
    const factTokens = index.tokenSets[i]
    if (factTokens.size === 0) continue
    const inter = [...tokens].filter((t) => factTokens.has(t)).length
    const union = new Set([...tokens, ...factTokens]).size
    const score = union ? inter / union : 0
    if (score > bestScore) {
      bestScore = score
      best = index.facts[i]
    }
  }
  return bestScore >= 0.25 ? best : undefined
}

function sourceNamedIn(sentence: string, index: FactIndex): ApprovedFact | undefined {
  const lower = sentence.toLowerCase()
  const source = index.sources.find((s) => s.length > 2 && lower.includes(s))
  if (!source) return undefined
  const i = index.sources.indexOf(source)
  return index.facts[i]
}

/**
 * Per-claim verdicts. A number with no anchor in `evidence` is always flagged
 * (`unsupported` when the sentence has no first-person/cited anchor, otherwise
 * `needs-citation`).
 */
export function checkEvidence(text: string, evidence: EditorialEvidence = {}): EvidenceReport {
  const index = indexFacts(evidence.facts)
  const claims: ClaimCheck[] = []

  for (const span of splitSentences(text)) {
    const sentence = span.text
    const metrics = extractMetricClaims(sentence)
    const firsthand = FIRSTHAND_OUTCOME.test(sentence)
    const clientStory = CLIENT_STORY.test(sentence)
    if (metrics.length === 0 && !firsthand && !clientStory) continue

    for (const claim of metrics) {
      const matchedFact =
        index.keyFacts.get(factKey(claim)) ??
        index.keyFacts.get(normalizeMetricValue(claim.value)) ??
        sourceNamedIn(sentence, index)?.text
      if (matchedFact) {
        claims.push({
          sentence,
          claim: claim.text,
          verdict: 'supported',
          matchedFact,
          reason: 'Matches approved evidence.',
        })
      } else if (hasMetricAnchor(sentence)) {
        claims.push({
          sentence,
          claim: claim.text,
          verdict: 'needs-citation',
          reason: 'First-person anchor is present, but the value is not in the approved facts.',
        })
      } else {
        claims.push({
          sentence,
          claim: claim.text,
          verdict: 'unsupported',
          reason: 'Number with no anchor in the approved evidence.',
        })
      }
    }

    if ((firsthand || clientStory) && metrics.length === 0) {
      const matched = findMatchedFact(sentence, index)
      if (matched) {
        claims.push({
          sentence,
          claim: sentence,
          verdict: 'supported',
          matchedFact: matched.text,
          reason: 'Matches approved evidence.',
        })
      } else {
        claims.push({
          sentence,
          claim: sentence,
          verdict: 'needs-citation',
          reason: clientStory
            ? 'Client story is not in the approved persona facts.'
            : 'Firsthand claim is not in the approved persona facts.',
        })
      }
    }
  }

  return {
    claims,
    supported: claims.filter((c) => c.verdict === 'supported').length,
    unsupported: claims.filter((c) => c.verdict === 'unsupported').length,
    needsCitation: claims.filter((c) => c.verdict === 'needs-citation').length,
  }
}

export type InventedClaimKind = 'firsthand_story' | 'achievement' | 'client_story' | 'metric'

export interface InventedClaim {
  sentence: string
  kind: InventedClaimKind
  excerpt: string
  reason: string
}

/**
 * Flags firsthand stories, achievements and metrics that are absent from the
 * approved facts. Never asserts the claim is false — only that it is unverified.
 */
export function detectInventedClaims(text: string, approvedFacts: ApprovedFacts = []): InventedClaim[] {
  const index = indexFacts(approvedFacts)
  const out: InventedClaim[] = []

  for (const span of splitSentences(text)) {
    const sentence = span.text
    const metrics = extractMetricClaims(sentence)
    const firsthand = FIRSTHAND_OUTCOME.test(sentence)
    const clientStory = CLIENT_STORY.test(sentence)
    if (metrics.length === 0 && !firsthand && !clientStory) continue

    const metricSupported = metrics.length > 0 && metrics.every((claim) => index.keys.has(factKey(claim)))
    const factMatched = findMatchedFact(sentence, index)
    // A topic-level fact match excuses a firsthand story, but it must not
    // excuse a number the approved facts do not contain.
    if (metricSupported || (metrics.length === 0 && factMatched)) continue

    const kind: InventedClaimKind = firsthand && ACHIEVEMENT.test(sentence)
      ? 'achievement'
      : clientStory
        ? 'client_story'
        : firsthand
          ? 'firsthand_story'
          : 'metric'

    out.push({
      sentence,
      kind,
      excerpt: metrics[0]?.text ?? sentence,
      reason: 'Not present in the approved persona facts. Confirm it is true before publishing.',
    })
  }

  return out
}
