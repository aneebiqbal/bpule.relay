/**
 * Deterministic revision for the Studio editor.
 *
 * Applies user instructions (shorten, expand, more technical, more personal,
 * different hook, adjust tone, honest) with pure string operations. When the
 * user selected a range, only that range is rewritten; everything outside it is
 * byte-identical. "Honest" removes unverified claims instead of inventing
 * support for them.
 */
import { extractMetricClaims, findIncompleteSentences, splitSentences } from '../intelligence/v2/post-quality'
import { checkEvidence, detectInventedClaims, type ApprovedFacts, type EditorialEvidence } from './evidence'

export interface ReviseSelection {
  start: number
  end: number
}

export type ReviseTone = 'professional' | 'casual' | 'direct' | 'formal' | 'warm'

export interface ReviseOptions {
  selection?: ReviseSelection
  maxWords?: number
  tone?: ReviseTone
  evidence?: EditorialEvidence
  approvedFacts?: ApprovedFacts
}

export interface ReviseResult {
  text: string
  changed: boolean
  applied: string[]
  unchangedOutsideSelection: boolean
}

const TECHNICAL_MAP: Record<string, string> = {
  helped: 'reduced friction in',
  fixed: 'resolved',
  'looked at': 'measured',
  things: 'components',
  'a lot of': 'many',
  'got better': 'improved',
}

const PERSONAL_MAP: Record<string, string> = {
  'the team': 'our team',
  'the results': 'our results',
  'the lesson': 'my lesson',
  'the takeaway': 'my takeaway',
}

const CONTRACTIONS: Record<string, string> = {
  "don't": 'do not',
  "can't": 'cannot',
  "won't": 'will not',
  "it's": 'it is',
  "we're": 'we are',
  "i'm": 'I am',
  "we've": 'we have',
  "that's": 'that is',
  "isn't": 'is not',
  "aren't": 'are not',
  "doesn't": 'does not',
  "didn't": 'did not',
}

const EXPANDED: Record<string, string> = Object.fromEntries(
  Object.entries(CONTRACTIONS).map(([contraction, expanded]) => [expanded, contraction]),
)

const HEDGES =
  /\b(really|just|actually|basically|quite|rather|very|simply|essentially|in my opinion|i think|i believe|i feel like|maybe|perhaps|somewhat)\b\s*/gi

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function instructionText(instructions: string | readonly string[]): string {
  return typeof instructions === 'string' ? instructions : instructions.join(' ')
}

function normalizeInstructions(instructions: string | readonly string[]): string[] {
  const raw = instructionText(instructions).toLowerCase()
  const tokens: string[] = []
  const has = (re: RegExp) => re.test(raw)
  if (has(/\b(shorten|shorter|trim|condense|tighten|concise)\b/)) tokens.push('shorten')
  if (has(/\b(expand|longer|elaborate|develop|more detail)\b/)) tokens.push('expand')
  if (has(/\b(more technical|technical|deeper|add technical)\b/)) tokens.push('more-technical')
  if (has(/\b(more personal|personal|first person|more human|more vulnerable)\b/)) tokens.push('more-personal')
  if (has(/\b(different hook|new hook|better hook|rewrite.*hook|hook)\b/)) tokens.push('different-hook')
  if (has(/\b(different angle|new angle|another angle|fresh angle|change (?:the )?angle|shift(?: the)? angle)\b/)) {
    tokens.push('different-angle')
  }
  if (has(/\b(honest|hallucin|unsupported|remove.*(claim|metric)|de-?hallucinat|verify|fact-?check)\b/)) tokens.push('honest')
  if (has(/\b(tone|sound more|more casual|more professional|more direct|more formal|more conversational|adjust.*tone)\b/)) {
    tokens.push('adjust-tone')
  }
  return tokens
}

function resolveTone(instructions: string | readonly string[], fallback?: ReviseTone): ReviseTone {
  const raw = instructionText(instructions).toLowerCase()
  if (/\b(casual|conversational|friendly|warm)\b/.test(raw)) return 'casual'
  if (/\b(direct|blunt|plain)\b/.test(raw)) return 'direct'
  if (/\b(formal|professional)\b/.test(raw)) return 'professional'
  return fallback ?? 'professional'
}

export function revisePost(
  text: string,
  instructions: string | readonly string[],
  options: ReviseOptions = {},
): ReviseResult {
  const tokens = normalizeInstructions(instructions)
  const tone = resolveTone(instructions, options.tone)
  const sel = options.selection
  const start = sel ? clamp(Math.floor(sel.start), 0, text.length) : 0
  const end = sel ? clamp(Math.floor(sel.end), start, text.length) : text.length
  const before = text.slice(0, start)
  const after = text.slice(end)
  let region = text.slice(start, end)
  const applied: string[] = []

  for (const token of tokens) {
    const next = applyInstruction(token, region, options, tone)
    if (next !== region) {
      region = next
      applied.push(token)
    }
  }

  const result = before + region + after
  const unchangedOutsideSelection = sel
    ? result.slice(0, start) === before && result.slice(start + region.length) === after
    : true

  return { text: result, changed: result !== text, applied, unchangedOutsideSelection }
}

function applyInstruction(
  token: string,
  region: string,
  options: ReviseOptions,
  tone: ReviseTone,
): string {
  switch (token) {
    case 'shorten':
      return shorten(region, options.maxWords ?? 120)
    case 'expand':
      return expand(region)
    case 'more-technical':
      return substitute(region, TECHNICAL_MAP)
    case 'more-personal':
      return morePersonal(region)
    case 'different-hook':
      return differentHook(region)
    case 'different-angle':
      return differentAngle(region)
    case 'adjust-tone':
      return adjustTone(region, tone)
    case 'honest':
      return honest(region, options)
    default:
      return region
  }
}

function importance(sentence: string): number {
  let score = 0
  if (extractMetricClaims(sentence).length > 0) score += 2
  if (/\b(I|we|my|our)\b/i.test(sentence)) score += 1.5
  if (/\b(aws|gcp|azure|kubernetes|docker|terraform|react|next\.?js|node|postgres|redis|mongodb|graphql|kafka|github)\b/i.test(sentence)) score += 1
  if (/\b(wrong|mistake|never|stopped|learned|lesson)\b/i.test(sentence)) score += 1
  if (sentence.length < 12) score -= 1
  return score
}

function shorten(region: string, maxWords: number): string {
  const paragraphs = region
    .split(/\n{2,}/)
    .map((paragraph, index) => ({ index, text: paragraph.trim() }))
    .filter((entry) => entry.text)

  const sentences: Array<{ text: string; para: number; global: number; score: number }> = []
  for (const entry of paragraphs) {
    splitSentences(entry.text).forEach((span, i) => {
      sentences.push({
        text: span.text,
        para: entry.index,
        global: sentences.length,
        score: importance(span.text) + (i === 0 ? 1 : 0),
      })
    })
  }
  if (sentences.length === 0) return region

  const keep = new Set<number>([0])
  let used = sentences[0].text.split(/\s+/).length
  const candidates = sentences.slice(1).sort((a, b) => b.score - a.score)
  for (const candidate of candidates) {
    const count = candidate.text.split(/\s+/).length
    if (used + count > maxWords) continue
    keep.add(candidate.global)
    used += count
  }

  const byParagraph = new Map<number, string[]>()
  for (const sentence of sentences) {
    if (!keep.has(sentence.global)) continue
    const list = byParagraph.get(sentence.para) ?? []
    list.push(sentence.text)
    byParagraph.set(sentence.para, list)
  }

  return [...byParagraph.keys()]
    .sort((a, b) => a - b)
    .map((para) => byParagraph.get(para)!.join(' '))
    .join('\n\n')
    .replace(HEDGES, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

function splitCompound(sentence: string): string[] {
  const match = sentence.match(/^(.*?), (and|but|or|yet|so) (.*?)([.!?])?$/)
  if (!match) return [sentence]
  const left = match[1].trim()
  const right = (match[3] ?? '').trim()
  if (!left || !right) return [sentence]
  const punctuation = match[4] ?? '.'
  return [`${left}.`, `${right[0].toUpperCase()}${right.slice(1)}${punctuation}`]
}

function expand(region: string): string {
  const paragraphs = region.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  const out = paragraphs.map((paragraph) => {
    const sentences: string[] = []
    for (const span of splitSentences(paragraph)) {
      if (span.text.split(/\s+/).length > 24) sentences.push(...splitCompound(span.text))
      else sentences.push(span.text)
    }
    return sentences.join(' ')
  })
  return out.join('\n\n').replace(/\be\.g\./gi, 'for example').replace(/\bi\.e\./gi, 'that is')
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function substitute(region: string, map: Record<string, string>): string {
  let out = region
  for (const [from, to] of Object.entries(map)) {
    out = out.replace(new RegExp(`\\b${escapeRegExp(from)}\\b`, 'gi'), (match) =>
      match[0] === match[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to,
    )
  }
  return out
}

function morePersonal(region: string): string {
  if (!/\b(I|we|my|our)\b/i.test(region)) return region
  return substitute(region, PERSONAL_MAP)
}

function hookScore(sentence: string): number {
  let score = 0
  if (extractMetricClaims(sentence).length > 0) score += 3
  if (/\b(I|we|my|our)\b/i.test(sentence)) score += 2
  if (/\b(wrong|mistake|never|stopped|actually|myth|truth)\b/i.test(sentence)) score += 1.5
  if (/\?$/.test(sentence)) score += 1
  const words = sentence.split(/\s+/).length
  if (words >= 8 && words <= 90) score += 1
  return score
}

function differentHook(region: string): string {
  const paragraphs = region.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  if (paragraphs.length === 0) return region
  const first = splitSentences(paragraphs[0])
  if (first.length < 2) return region
  let best = 0
  for (let i = 1; i < first.length; i++) {
    if (hookScore(first[i].text) > hookScore(first[best].text)) best = i
  }
  if (best === 0) return region
  const reordered = [first[best], ...first.slice(0, best), ...first.slice(best + 1)]
  paragraphs[0] = reordered.map((s) => s.text).join(' ')
  return paragraphs.join('\n\n')
}

/**
 * Lead with a different line. When the opener already is the strongest line,
 * rotate the next strongest into its place; when the opener is a single line,
 * swap in the strongest later paragraph. Every sentence survives.
 */
function differentAngle(region: string): string {
  const paragraphs = region.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  if (paragraphs.length < 2) return region

  const first = splitSentences(paragraphs[0]).map((span) => span.text).filter(Boolean)
  if (first.length >= 2) {
    let best = 1
    for (let i = 2; i < first.length; i++) {
      if (hookScore(first[i]) > hookScore(first[best])) best = i
    }
    paragraphs[0] = [first[best], ...first.slice(0, best), ...first.slice(best + 1)].join(' ')
    return paragraphs.join('\n\n')
  }

  let best = 1
  for (let i = 2; i < paragraphs.length; i++) {
    if (hookScore(paragraphs[i]) > hookScore(paragraphs[best])) best = i
  }
  const swapped = [...paragraphs]
  swapped[0] = paragraphs[best]
  swapped[best] = paragraphs[0]
  return swapped.join('\n\n')
}

function adjustTone(region: string, tone: ReviseTone): string {
  let out = region
  if (tone === 'casual' || tone === 'warm') {
    out = substitute(out, EXPANDED)
    out = substitute(out, {
      utilize: 'use', therefore: 'so', however: 'but', additionally: 'also', purchase: 'buy', assist: 'help',
    })
  } else {
    out = substitute(out, CONTRACTIONS)
    out = out.replace(HEDGES, '')
  }
  if (tone === 'direct') out = out.replace(HEDGES, '')
  return out.replace(/\s{2,}/g, ' ').trim()
}

function honest(region: string, options: ReviseOptions): string {
  let out = region.replace(/(\b[a-zA-Z]{2,})(\d{1,4})\b/g, '$1 $2')

  const incomplete = new Set(findIncompleteSentences(out))
  if (incomplete.size > 0) {
    out = splitSentences(out)
      .filter((span) => !incomplete.has(span.text))
      .map((span) => span.text)
      .join(' ')
  }

  const approved = options.approvedFacts ?? options.evidence?.facts ?? []
  const invented = detectInventedClaims(out, approved)
  if (invented.length > 0) {
    const drop = new Set(invented.filter((claim) => claim.kind !== 'metric').map((claim) => claim.sentence))
    out = splitSentences(out)
      .filter((span) => !drop.has(span.text))
      .map((span) => span.text)
      .join(' ')
  }

  const report = checkEvidence(out, options.evidence ?? {})
  const flagged = report.claims.filter((claim) => claim.verdict !== 'supported')
  if (flagged.length > 0) {
    out = splitSentences(out)
      .map((span) => {
        let sentence = span.text
        for (const claim of flagged) {
          if (claim.sentence !== span.text) continue
          sentence = sentence.replace(claim.claim, '')
        }
        sentence = sentence.replace(/\s{2,}/g, ' ').replace(/\s+([.,;])/g, '$1').trim()
        if (sentence.split(/\s+/).filter(Boolean).length < 3) return ''
        if (/\b(from|to|by|of|than|and|or)\s+(to|from|by|of|than)?\s*[.,;]?\s*$/.test(sentence)) return ''
        return sentence
      })
      .filter(Boolean)
      .join(' ')
  }

  return out.trim()
}
