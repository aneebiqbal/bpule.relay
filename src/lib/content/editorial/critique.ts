/**
 * Structured post critique for the Studio editor.
 *
 * Pure and browser-safe. Reuses the quality gate in
 * `intelligence/v2/post-quality.ts` for the checks it already owns (banned
 * phrases/hooks, listicles, spacing) and adds the editorial checks the gate
 * does not need (repetition, weak conclusions, unsupported metrics).
 */
import {
  evaluatePostQuality,
  findGenericHooks,
  findIncompleteSentences,
  findMalformedNumbers,
  findMalformedSentences,
  findRepetition,
  findUnsupportedMetrics,
  findWeakConclusions,
  type CritiqueLabel,
} from '../intelligence/v2/post-quality'

export interface CritiqueIssue {
  label: CritiqueLabel
  excerpt: string
  message: string
  /** Character offset in the source text, or -1 when not located. */
  index: number
}

export interface PostCritique {
  issues: CritiqueIssue[]
  labels: CritiqueLabel[]
  wordCount: number
  gate: ReturnType<typeof evaluatePostQuality>
}

function labelForGateFailure(failure: string): CritiqueLabel {
  if (failure.startsWith('BANNED:')) return 'BANNED_PHRASE'
  if (failure.startsWith('HOOK:')) return 'BANNED_HOOK'
  if (failure === 'LISTICLE' || failure === 'LISTICLE_OPENER') return 'LISTICLE'
  if (failure === 'UNVERIFIED_METRIC') return 'UNSUPPORTED_METRIC'
  if (failure === 'TRUNCATED' || failure === 'INCOMPLETE_END' || failure === 'MALFORMED_SENTENCE') {
    return 'INCOMPLETE_SENTENCE'
  }
  if (failure === 'BAD_SPACING') return 'MALFORMED_NUMBER'
  return 'QUALITY_GATE'
}

function excerptForGateFailure(text: string, failure: string): string {
  if (failure.startsWith('BANNED:')) return failure.match(/"([^"]+)"/)?.[1] ?? ''
  if (failure.startsWith('HOOK:')) return text.split('\n').find((l) => l.trim())?.trim() ?? ''
  if (failure === 'UNVERIFIED_METRIC') {
    return findUnsupportedMetrics(text).find(() => true)?.text ?? ''
  }
  if (failure === 'BAD_SPACING') return findMalformedNumbers(text)[0] ?? ''
  if (failure === 'MALFORMED_SENTENCE') return findMalformedSentences(text)[0] ?? ''
  if (failure === 'TRUNCATED' || failure === 'INCOMPLETE_END') {
    return findIncompleteSentences(text)[0] ?? ''
  }
  return ''
}

export function critiquePost(text: string): PostCritique {
  const gate = evaluatePostQuality(text)
  const issues: CritiqueIssue[] = []
  const push = (label: CritiqueLabel, excerpt: string, message: string, index = -1) => {
    issues.push({ label, excerpt, message, index })
  }

  // Checks already owned by the gate — mapped, not re-implemented.
  for (const failure of gate.failures) {
    push(labelForGateFailure(failure), excerptForGateFailure(text, failure), failure)
  }
  for (const warning of gate.warnings) {
    if (warning === 'UNVERIFIED_METRIC') push('UNSUPPORTED_METRIC', '', warning)
  }

  // Editorial checks the gate does not run.
  for (const hook of findGenericHooks(text)) {
    push('GENERIC_HOOK', hook, 'Generic hook — lead with a specific detail or number instead.')
  }
  for (const sentence of findIncompleteSentences(text)) {
    push('INCOMPLETE_SENTENCE', sentence, 'Sentence is incomplete or fragmented.')
  }
  for (const number of findMalformedNumbers(text)) {
    push('MALFORMED_NUMBER', number, `Malformed number "${number}" — separate the digits from the word.`)
  }
  for (const hit of findRepetition(text)) {
    push('REPETITION', `${hit.a} … ${hit.b}`, 'Near-duplicate sentence — merge or cut one.')
  }
  for (const claim of findUnsupportedMetrics(text)) {
    push('UNSUPPORTED_METRIC', claim.text, `Metric "${claim.text}" has no anchor in its sentence.`, claim.index)
  }
  for (const closing of findWeakConclusions(text)) {
    push('WEAK_CONCLUSION', closing, 'Weak conclusion — end with a specific takeaway or a real question.')
  }

  const deduped = issues.filter((issue, i) => issues.findIndex(
    (other) => other.label === issue.label && other.excerpt === issue.excerpt,
  ) === i)

  return {
    issues: deduped,
    labels: [...new Set(deduped.map((issue) => issue.label))],
    wordCount: gate.wordCount,
    gate,
  }
}
