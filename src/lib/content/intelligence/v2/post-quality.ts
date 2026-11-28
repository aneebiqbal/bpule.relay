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
  "Here's why",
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
  const anchorInSentence = /\b(?:(?:I|we|my|our team)\s+(?:\w+\s+){0,3}?(?:found|measured|noticed|observed|ran|saw|built|shipped|deployed|migrated|reduced|cut|increased|improved|learned)|in our case|in production|at [A-Z][a-z]+|according to|data from)\b/i
  for (const sentence of caption.split(/(?<=[.!?])\s+/)) {
    if (metricSentence.test(sentence) && !anchorInSentence.test(sentence)) failures.push('UNVERIFIED_METRIC')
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
