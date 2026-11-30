/**
 * Post quality gate — pure, dependency-free, safe to run in the browser.
 *
 * Extracted from the daily brief engine so the Studio editor can review a draft
 * as it is typed without pulling the AI runtime, embeddings or any server-only
 * module into the client bundle. The engine re-exports this for compatibility.
 */

export interface PostQualityResult {
  passed: boolean
  failures: string[]
  warnings: string[]
  wordCount: number
}

export const BANNED_PHRASES = [
  "In today's fast-paced",
  "In today's rapidly changing",
  "Here's the thing",
  "Let that sink in",
  "Game changer",
  "The future is here",
  "The future is now",
  "Thoughts?",
  "Agree?",
  "Let that marinate",
  "Here's the kicker",
  "It's not rocket science",
  "At the end of the day",
  "In a world where",
  "Picture this",
  "Imagine this",
  "What if I told you",
  "Buckle up",
  "Let's dive in",
  "Let's unpack",
  "The bottom line",
  "The hard truth",
  "The uncomfortable truth",
  "I'm going to be honest",
  "Hot take:",
  "Unpopular opinion:",
]

export const BANNED_HOOK_PATTERNS = [
  /^Have you ever/i,
  /^Did you know/i,
  /^Think about it/i,
  /^Consider this/i,
  /^Why do so many/i,
  /^Most people don't/i,
  /^The real reason/i,
  /^Here's what/i,
]

/**
 * Signatures of a dropped word: a determiner stranded before punctuation or a
 * preposition, a relative pronoun before a bare infinitive, a bare number
 * before a verb, an auxiliary stranded before punctuation.
 */
const MALFORMED_SENTENCE_PATTERNS = [
  /\b(?:the|a|an|their|our|my|his|her|its|this|that|these|those)\s*[,.;:?!]/,
  /\b(?:the|a|an)\s+(?:of|to|in|for|with|by|from|at|on|as)\b/i,
  /\b(?:that|which|who)\s+to\s/i,
  // A number whose noun was dropped ("5 of.", "10 to,"). Requiring the
  // punctuation keeps valid ranges ("from 500 to 2,000") and counts
  // ("5 of the candidates") intact.
  /\b\d+\s+(?:drop|out|of|to|in|for|with)\s*[,.;:?!]/i,
  /\b(?:is|are|was|were|be|been|being|has|have|had)\s*[,.;:?!]/,
]

/**
 * Finite verb forms we accept as evidence a sentence is complete. Participles
 * ("having", "leaving", "prioritizing") are deliberately excluded: a sentence
 * built only from them is a fragment, which is exactly what we are hunting.
 */
const FINITE_VERBS = new Set(
  (
    'am is are was were be been being have has had do does did will would shall should can could may might must ought ' +
    'get got make makes made take takes took keep keeps kept build builds built ship ships shipped deploy deploys deployed ' +
    'run runs ran cut cuts reduce reduces reduced increase increases increased improve improves improved measure measures measured ' +
    'find finds found see sees saw notice notices noticed realise realises realised realize realizes realized learn learns learned ' +
    'decide decides decided change changes changed work works worked hire hires hired leave leaves left stay stays stayed ' +
    'focus focuses focused spend spends spent waste wastes wasted lose loses lost win wins won fail fails failed ' +
    'succeed succeeds succeeded matter matters mattered help helps helped hurt hurts cost costs create creates created ' +
    'use uses used try tries tried start starts started stop stops stopped end ends ended begin begins began ' +
    'become becomes became seem seems seemed look looks looked feel feels felt think thinks thought believe believes believed ' +
    'know knows knew want wants wanted need needs needed offer offers offered give gives gave bring brings brought ' +
    'set sets put puts add adds added remove removes removed replace replaces replaced move moves moved grow grows grew ' +
    'scale scales scaled break breaks broke fix fixes fixed test tests tested review reviews reviewed write writes wrote ' +
    'read reads speak speaks spoke tell tells told ask asks asked answer answers answered call calls called meet meets met ' +
    'talk talks talked sit sits sat stand stands stood fall falls fell rise rises rose raise raises raised drop drops dropped ' +
    'pick picks picked choose chooses chose lead leads led follow follows followed push pushes pushed send sends sent ' +
    'receive receives received open opens opened close closes closed turn turns turned pay pays paid wait waits waited ' +
    'watch watches watched hear hears heard understand understands understood remember remembers remembered trust trusts trusted ' +
    'value values valued matter matters mattered help helps helped seem seems seemed ' +
    'came went bought drew drove ate fought flew forgot lent rode shook showed slept sold stole stuck swore swept swam threw woke wore drank rang sank tore wound held'
  ).split(/\s+/),
)

/**
 * Regular past-tense ("lifted") and third-person ("beats") forms are finite even
 * when the base verb is missing from the list above. "-ing" stays excluded: a
 * sentence built only from participles is exactly the fragment we hunt.
 */
function isFiniteVerbForm(word: string): boolean {
  if (verbStems(word).some((stem) => FINITE_VERBS.has(stem))) return true
  if (word.length >= 4 && /ed$/.test(word)) return true
  return word.length >= 4 && /(es|s)$/.test(word) && !/(ss|us|is|ics)$/.test(word)
}

const VERB_PREFIXES = ['re', 'un', 'over', 'under', 'mis', 'pre', 'out', 'up', 'down', 'de', 'co', 'post', 'sub']
const VERB_SUFFIXES = ['ed', 'ing', 'es', 's', 'd']

/** "reworked" -> rework/worked, "stopped" -> stop. Enough for verb detection. */
function verbStems(word: string): string[] {
  const stems = [word]
  for (const prefix of VERB_PREFIXES) {
    if (word.startsWith(prefix) && word.length > prefix.length + 3) stems.push(word.slice(prefix.length))
  }
  for (const suffix of VERB_SUFFIXES) {
    if (word.endsWith(suffix) && word.length > suffix.length + 3) {
      const base = word.slice(0, -suffix.length)
      stems.push(base, base.replace(/(.)\1$/, '$1'))
    }
  }
  return stems
}

/** A sentence with several words and no finite verb is a fragment. */
export function isSentenceFragment(sentence: string): boolean {
  const words = sentence.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean)
  if (words.length < 4) return false
  return !words.some((word) => isFiniteVerbForm(word))
}

export function isMalformedSentence(sentence: string): boolean {
  if (MALFORMED_SENTENCE_PATTERNS.some((pattern) => pattern.test(sentence))) return true
  return isSentenceFragment(sentence)
}

/** Sentences the gate calls malformed (dropped word, stranded determiner, fragment). */
export function findMalformedSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0 && isMalformedSentence(sentence))
}

export function evaluatePostQuality(caption: string): PostQualityResult {
  const failures: string[] = []
  const warnings: string[] = []

  // Factual: no fabricated numbers without context
  const fakeMetrics = /\b(\d+%|\d+x|\+\d+%).*(improvement|increase|decrease|faster|better)/gi
  if (fakeMetrics.test(caption) && !caption.includes('according to') && !caption.includes('data from')) {
    warnings.push('UNVERIFIED_METRIC')
  }

  // QA BUG-11-11: instruction leakage — the model's directions, not the post.
  const INSTRUCTION_LEAKAGE: RegExp[] = [
    /\b(as an ai|as a language model|i cannot|I'm unable|I'm just an ai|here is (a|the) (post|caption|linkedin|thread)|sure, here|hope this helps|let me know if)\b/i,
    /\b(write (a|the|your) (post|caption|linkedin post|thread)|in conclusion|to summarize|in summary|as requested)\b/i,
  ]
  for (const re of INSTRUCTION_LEAKAGE) {
    if (re.test(caption)) failures.push('INSTRUCTION_LEAKAGE')
  }

  // QA BUG-11-11: template markers and unfilled placeholders.
  if (/\{\{[^}]+\}\}|\[[^\]]*(?:insert|your|here|name|company|client)[^\]]*\]|<[^>]*(?:insert|your|here)[^>]*>|\bTODO\b|\bLorem ipsum\b/i.test(caption)) {
    failures.push('TEMPLATE_MARKER')
  }

  // QA BUG-11-11: an outcome metric is only credible when the persona backs it
  // with their own experience or a cited source, in the same sentence.
  const metricSentence = /\b\d+%|\b\d+x\b/i
  for (const sentence of caption.split(/(?<=[.!?])\s+/)) {
    if (metricSentence.test(sentence) && !hasMetricAnchor(sentence)) failures.push('UNVERIFIED_METRIC')
  }

  // Hard rule: no em dashes
  if (/[\u2014\u2013\u2015]/.test(caption) || caption.includes('—') || caption.includes('–')) {
    failures.push('EM_DASH')
  }

  // Hard rule: must have paragraph breaks (not a wall of text)
  const paragraphs = caption.split('\n\n').filter(p => p.trim().length > 0)
  if (paragraphs.length < 3) failures.push('NEEDS_PARAGRAPHS')

  // Hard rule: no paragraph should be longer than 3 sentences
  for (const p of paragraphs) {
    const sentences = p.split(/[.!?]+/).filter(s => s.trim().length > 5)
    if (sentences.length > 3) failures.push('PARAGRAPH_TOO_LONG')
  }

  // Hard rule: max 250 words
  const wordCount = caption.split(/\s+/).length
  if (wordCount < 50) failures.push('TOO_SHORT')
  if (wordCount > 250) failures.push('TOO_LONG')

  // Broken content detection
  // Truncated sentences (ends mid-word or with incomplete phrase)
  if (/(\bthan\s+an?\s*$|\bwith\s+an?\s*$|\bfor\s+an?\s*$|\bof\s+an?\s*$)/m.test(caption)) {
    failures.push('TRUNCATED')
  }
  // Missing space after number ("under10" → "under 10")
  if (/\d+[a-zA-Z]{2,}/.test(caption) && !/\d+\s*(%|minutes?|hours?|days?|weeks?|months?|years?|x)/.test(caption)) {
    const badSpacing = caption.match(/\d+[a-zA-Z]{2,}/g)
    if (badSpacing && badSpacing.some(s => !/^\d+(%|min|hr|wk|mo|yr|x$)/.test(s))) {
      failures.push('BAD_SPACING')
    }
  }
  // Grammar: "Each additional added" type errors
  if (/\b(each|every|all|both)\s+\w+\s+(added|made|had|has|was|were)\b/i.test(caption)) {
    failures.push('GRAMMAR_ERROR')
  }
  // Dropped words ("an ATS that to streamline", "taking an of 10")
  if (caption.split(/(?<=[.!?])\s+/).some((sentence) => isMalformedSentence(sentence))) {
    failures.push('MALFORMED_SENTENCE')
  }
  // Sentence doesn't end with proper punctuation
  const lastLine = caption.trim().split('\n').pop()?.trim() ?? ''
  if (lastLine && !/[.!?]$/.test(lastLine) && lastLine.length > 10) {
    failures.push('INCOMPLETE_END')
  }

  // Anti-slop: banned phrases
  for (const phrase of BANNED_PHRASES) {
    if (caption.toLowerCase().includes(phrase.toLowerCase())) {
      failures.push(`BANNED: "${phrase}"`)
    }
  }

  // Anti-slop: banned hooks
  for (const pattern of BANNED_HOOK_PATTERNS) {
    if (pattern.test(caption)) {
      failures.push(`HOOK: ${pattern.source}`)
    }
  }

  // Anti-listicle: detect numbered "best practices" / "tips" format
  const numberedItems = caption.match(/^\d+\.\s+\*\*/gm) || []
  if (numberedItems.length >= 3) failures.push('LISTICLE')
  if (/here are (some|the|my|top|key|best)/i.test(caption)) failures.push('LISTICLE_OPENER')

  // Formatting
  if ((caption.match(/[\u{1F300}-\u{1F9FF}]/gu) || []).length > 0) failures.push('EMOJI')
  if ((caption.match(/#[a-zA-Z]/g) || []).length > 2) failures.push('HASHTAGS')
  if (/!$/.test(caption.trim())) failures.push('EXCLAMATION')

  const passed = failures.length === 0
  return { passed, failures, warnings, wordCount }
}

// ---------------------------------------------------------------------------
// Editorial forensics — additive, pure, browser-safe.
//
// `evaluatePostQuality` above is unchanged. These helpers expose the same
// checks plus a few the gate does not need, so the Studio editorial pipeline
// (critique / evidence / revision) can reuse them instead of re-implementing
// regexes. Do not add node-only imports here.
// ---------------------------------------------------------------------------

export const CRITIQUE_LABELS = [
  'GENERIC_HOOK',
  'REPETITION',
  'INCOMPLETE_SENTENCE',
  'MALFORMED_NUMBER',
  'UNSUPPORTED_METRIC',
  'INVENTED_OUTCOME',
  'WEAK_CONCLUSION',
  'LISTICLE',
  'BANNED_PHRASE',
  'BANNED_HOOK',
  'QUALITY_GATE',
] as const

export type CritiqueLabel = (typeof CRITIQUE_LABELS)[number]

export interface SentenceSpan {
  text: string
  start: number
  end: number
  terminated: boolean
}

/**
 * Split text into sentence-ish spans. A span ends at `.`, `!`, `?` (terminated)
 * or at a line break (not terminated), so a paragraph that stops mid-thought is
 * detectable. Offsets are relative to the input string.
 */
export function splitSentences(text: string): SentenceSpan[] {
  const spans: SentenceSpan[] = []
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    // A period between digits is a decimal, not a sentence boundary.
    if (ch === '.' && /[0-9]/.test(text[i - 1] ?? '') && /[0-9]/.test(text[i + 1] ?? '')) {
      continue
    }
    if (ch === '.' || ch === '!' || ch === '?') {
      let j = i + 1
      while (j < text.length && (text[j] === '.' || text[j] === '!' || text[j] === '?')) j++
      const seg = text.slice(start, j)
      if (seg.trim()) spans.push({ text: seg.trim(), start, end: j, terminated: true })
      start = j
      i = j - 1
    } else if (ch === '\n') {
      const seg = text.slice(start, i)
      if (seg.trim()) spans.push({ text: seg.trim(), start, end: i, terminated: false })
      start = i + 1
    }
  }
  const tail = text.slice(start)
  if (tail.trim()) spans.push({ text: tail.trim(), start, end: text.length, terminated: false })
  return spans
}

// Additive: self-reported outcome verbs ("we grew", "we lifted", "we closed")
// are anchors too. Without them a first-person result was flagged as
// unsupported even though the persona is the source.
export const METRIC_ANCHOR_PATTERN =
  /\b(?:(?:I|we|my|our team)\s+(?:\w+\s+){0,3}?(?:found|measured|noticed|observed|ran|saw|built|shipped|deployed|migrated|reduced|cut|increased|improved|learned|grew|grown|fell|rose|risen|lifted|dropped|saved|shaved|reached|hit|doubled|tripled|closed|won|delivered|launched|scaled|held|boosted|slashed|trimmed|negotiated|redesigned|published|filled|sourced|replaced|kept|reported|targeted|produced|carried|compounded|renewed|approved|asked|changed)|in our case|in production|at [A-Z][a-z]+|according to|data from)\b/i

/** True when a sentence carries a first-person or cited anchor for its metric. */
export function hasMetricAnchor(sentence: string): boolean {
  return METRIC_ANCHOR_PATTERN.test(sentence)
}

const NUMBER_WORD = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen'
const TIME_UNIT = 'minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|yrs?|seconds?|secs?|ms\\b'
const COUNT_UNIT =
  '%|x\\b|percent\\b|users?|requests?|transactions?|records?|rows?|times?|fold|points?|dollars?|k\\b|m\\b|b\\b'

const DIGIT_METRIC_RE = new RegExp(
  `\\b(\\d[\\d,]*(?:\\.\\d+)?)\\s*(${TIME_UNIT}|${COUNT_UNIT})?(?![a-zA-Z])`,
  'gi',
)
const WORD_TIME_RE = new RegExp(`\\b(${NUMBER_WORD}|a|an)\\s+(${TIME_UNIT})\\b`, 'gi')
const WORD_COUNT_RE = new RegExp(`\\b(${NUMBER_WORD})\\s+(${COUNT_UNIT})\\b`, 'gi')

export interface MetricClaim {
  value: string
  unit: string
  text: string
  sentence: string
  index: number
}

/** Extract numeric claims (digits or number words) with optional units. */
export function extractMetricClaims(text: string): MetricClaim[] {
  const out: MetricClaim[] = []
  for (const m of text.matchAll(DIGIT_METRIC_RE)) {
    const value = m[1].replace(/,/g, '')
    if (!m[2] && /^\d{4}$/.test(value) && Number(value) >= 1900 && Number(value) <= 2100) continue
    out.push({
      value,
      unit: (m[2] ?? '').toLowerCase(),
      text: m[0],
      sentence: '',
      index: m.index ?? 0,
    })
  }
  for (const m of text.matchAll(WORD_TIME_RE)) {
    out.push({
      value: m[1].toLowerCase(),
      unit: m[2].toLowerCase(),
      text: m[0],
      sentence: '',
      index: m.index ?? 0,
    })
  }
  for (const m of text.matchAll(WORD_COUNT_RE)) {
    out.push({
      value: m[1].toLowerCase(),
      unit: m[2].toLowerCase(),
      text: m[0],
      sentence: '',
      index: m.index ?? 0,
    })
  }
  out.sort((a, b) => a.index - b.index)
  return out
}

const DANGLING_TAIL =
  /\b(is|was|were|are|be|been|being|has|have|had|will|would|could|should|can|may|might|must|to|of|for|with|from|by|at|in|on|and|but|or|nor|than|that|which|who|whom|whose|because|since|until|while|as|if|unless|about|into|over|under|after|before|during|against|between|through|across|per|via|an?|the|my|our|your|their|its|his|her|this|these|those|such|more|most|less|least|much|many|some|any|all|both|each|every|either|neither|no|not|only|also|just|even|still|yet|already|then|there|here|what|when|where|why|how)\s*$/i

/** Sentences that stop mid-thought, start lowercase mid-text, or are unbalanced. */
export function findIncompleteSentences(text: string): string[] {
  const out: string[] = []
  const spans = splitSentences(text)
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i].text.trim()
    if (!s) continue
    const body = s.replace(/["')\]]+$/, '').trim()
    if (!body) continue
    if ((!spans[i].terminated && !/[.!?]$/.test(body)) || DANGLING_TAIL.test(body)) {
      out.push(s)
      continue
    }
    // A lowercase start after a sentence boundary is a fragment or a run-on.
    if (i > 0 && /^[a-z]/.test(body)) {
      out.push(s)
      continue
    }
    const quotes = (body.match(/"/g) || []).length
    const opens = (body.match(/\(/g) || []).length
    const closes = (body.match(/\)/g) || []).length
    if (quotes % 2 !== 0 || opens !== closes) out.push(s)
  }
  return out
}

const KNOWN_NUMBER_WORD =
  /^\d+(?:%|x|min|mins|minute|minutes|hr|hrs|hour|hours|d|day|days|w|wk|week|weeks|mo|month|months|yr|year|years|k|m|b|ms|s|sec|secs|second|seconds|gb|mb|tb|kb|px|fps|st|nd|rd|th)$/i

/** "under10", "30percent", "5mins" — digits fused to words. */
export function findMalformedNumbers(text: string): string[] {
  const out = new Set<string>()
  for (const m of text.match(/\b[a-zA-Z]{2,}\d+\b/g) ?? []) out.add(m)
  for (const m of text.match(/\b\d+[a-zA-Z]{2,}\b/g) ?? []) {
    if (!KNOWN_NUMBER_WORD.test(m)) out.add(m)
  }
  return [...out]
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'of', 'to', 'in', 'on', 'for', 'with',
  'is', 'are', 'was', 'were', 'it', 'its', 'this', 'that', 'these', 'those',
  'we', 'i', 'you', 'they', 'our', 'my', 'your', 'their', 'as', 'at', 'by',
  'from', 'be', 'been', 'has', 'have', 'had', 'not', 'so', 'if', 'when',
  'while', 'after', 'before', 'into', 'over', 'under', 'again', 'than',
])

export function contentTokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w))
}

export interface RepetitionHit {
  a: string
  b: string
  similarity: number
}

/** Near-duplicate sentences by Jaccard overlap of content words. */
export function findRepetition(text: string, threshold = 0.8): RepetitionHit[] {
  const sentences = splitSentences(text)
    .map((s) => s.text)
    .filter((s) => contentTokens(s).length >= 4)
  const hits: RepetitionHit[] = []
  for (let i = 0; i < sentences.length; i++) {
    const setA = new Set(contentTokens(sentences[i]))
    for (let j = i + 1; j < sentences.length; j++) {
      const setB = new Set(contentTokens(sentences[j]))
      const inter = [...setA].filter((t) => setB.has(t)).length
      const union = new Set([...setA, ...setB]).size
      const similarity = union ? inter / union : 0
      if (similarity >= threshold) hits.push({ a: sentences[i], b: sentences[j], similarity })
    }
  }
  return hits
}

const WEAK_CLOSERS =
  /^(in conclusion|to summarize|in summary|that'?s (it|all)|so yeah|anyways?|hope this helps|let me know (if|what)|thoughts\?|agree\?|thanks for reading|feel free to|drop a comment|what do you think\?|the bottom line|that'?s the (lesson|takeaway))/i

/** The final sentence, when it is a generic sign-off rather than a takeaway. */
export function findWeakConclusions(text: string): string[] {
  const spans = splitSentences(text)
  if (spans.length === 0) return []
  const last = spans[spans.length - 1].text
  return WEAK_CLOSERS.test(last) ? [last] : []
}

const GENERIC_HOOK_PATTERNS = [
  /^(i think|i believe|in my opinion|today i (want|wanted) to|just wanted to share|i wanted to talk about|excited to (share|announce)|thrilled to|happy to announce|we live in|it'?s no secret|many people|most people|people often|have you ever|did you know|think about it|consider this|why do so many|here'?s what|here'?s why|let'?s talk about|in this (post|article)|welcome to|going forward|moving forward)\b/i,
]

/** First-line openers that could have been written by anyone. */
export function findGenericHooks(text: string): string[] {
  const firstLine = text.split('\n').find((l) => l.trim())?.trim() ?? ''
  if (!firstLine) return []
  return GENERIC_HOOK_PATTERNS.some((re) => re.test(firstLine)) ? [firstLine] : []
}

const OUTCOME_VERB =
  /\b(drop|dropped|reduce|reduced|increase|increased|improve|improved|cut|grow|grew|faster|slower|save|saved|shave|shaved|down from|from\b.+\bto\b)\b/i

function isOutcomeMetric(claim: MetricClaim, sentence: string): boolean {
  if (claim.unit === '%' || claim.unit === 'percent' || claim.unit === 'x' || claim.unit === 'fold' || claim.unit === 'points' || claim.unit === 'dollars') return true
  return OUTCOME_VERB.test(sentence)
}

/** Outcome metrics whose sentence carries no first-person or cited anchor. */
export function findUnsupportedMetrics(text: string): MetricClaim[] {
  const out: MetricClaim[] = []
  for (const span of splitSentences(text)) {
    if (hasMetricAnchor(span.text)) continue
    for (const claim of extractMetricClaims(span.text)) {
      if (!isOutcomeMetric(claim, span.text)) continue
      claim.sentence = span.text
      claim.index = span.start + claim.index
      out.push(claim)
    }
  }
  return out
}
