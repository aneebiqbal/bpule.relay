/**
 * Claim-level grounding.
 *
 * The judge's "grounded" failure is specific: a draft adds a plausible detail
 * (a number, a client, a capability, a timeline) that the approved evidence
 * never contained. This module is the deterministic half of that judgement:
 * it extracts consequential claims from a draft, then checks each claim's key
 * terms against the approved evidence.
 *
 * A claim is supported only when every key term appears in the evidence
 * (normalized, hyphen-insensitive). Numbers/amounts/dates/percentages must
 * appear literally. A claim wrapped in a hedge ("could", "might", "one
 * possible approach") is `unverifiable`, never `unsupported`. Ordinary
 * conversation (pleasantry, questions) is never extracted at all.
 *
 * Pure and total: no model call, no I/O, never throws.
 */

export type ClaimCategory =
  | 'recipient_identity'
  | 'recipient_activity'
  | 'sender_experience'
  | 'portfolio_achievement'
  | 'technical_capability'
  | 'product_functionality'
  | 'customer_count'
  | 'pricing'
  | 'budget'
  | 'timeline'
  | 'commercial_promise'
  | 'quantified'

export interface ConsequentialClaim {
  category: ClaimCategory
  /** The exact span of the draft the claim was read from. */
  excerpt: string
  /** Normalized key terms; every one must appear in the evidence. */
  terms: string[]
  /** Hedged claims cannot be verified either way. */
  hedged: boolean
}

export interface ClaimVerification {
  supported: string[]
  unsupported: string[]
  unverifiable: string[]
  /** Unsupported claims that must never send (identity, money, achievements). */
  unsupportedCritical: string[]
  /** Unsupported vague claims a regeneration can repair by naming evidence. */
  unsupportedMinor: string[]
}

export interface ClaimGroundingInput {
  /** Approved evidence: signal, company, tags, strategy proof/allowed-now. */
  grounding?: string[] | null
  /** Approved first-person claims from the sender's proof / sender review. */
  approvedClaims?: string[] | null
}

const NUMBER_WORDS: Record<string, string> = {
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6',
  seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12',
  twenty: '20', thirty: '30', forty: '40', fifty: '50', sixty: '60',
  seventy: '70', eighty: '80', ninety: '90', hundred: '100', thousand: '1000',
}
const NUMBER_WORD_RE = Object.keys(NUMBER_WORDS).join('|')
const QUANTITY = `(?:\\d+(?:[.,]\\d+)?|\\b(?:${NUMBER_WORD_RE})\\b)`

/** Function words, fillers and vague qualifiers that carry no checkable fact. */
const STOPWORDS = new Set([
  'a', 'an', 'the', 'this', 'that', 'these', 'those', 'my', 'your', 'his',
  'her', 'its', 'our', 'their', 'mine', 'yours', 'ours', 'theirs', 'some',
  'any', 'all', 'both', 'each', 'every', 'few', 'many', 'much', 'more',
  'most', 'other', 'others', 'another', 'such', 'what', 'which', 'who',
  'whom', 'whose', 'whatever', 'whichever', 'no', 'nor', 'not', 'only',
  'own', 'same', 'so', 'than', 'too', 'very', 'just', 'also', 'really',
  'quite', 'actually', 'basically', 'literally', 'simply', 'honestly',
  'frankly', 'indeed', 'exactly', 'certainly', 'definitely', 'absolutely',
  'totally', 'completely', 'obviously', 'clearly', 'probably', 'perhaps',
  'possibly', 'maybe', 'hopefully', 'currently', 'recently', 'now', 'then',
  'here', 'there', 'when', 'where', 'why', 'how', 'again', 'still', 'yet',
  'already', 'always', 'never', 'often', 'sometimes', 'usually', 'generally',
  'typically', 'mainly', 'mostly', 'partly', 'fully', 'highly', 'especially',
  'particularly', 'etc', 'even', 'ever', 'almost', 'nearly', 'roughly',
  'approximately', 'around', 'about', 'above', 'across', 'after', 'against',
  'along', 'among', 'as', 'at', 'before', 'behind', 'below', 'beneath',
  'beside', 'between', 'beyond', 'by', 'down', 'during', 'except', 'for',
  'from', 'in', 'inside', 'into', 'like', 'near', 'of', 'off', 'on', 'onto',
  'out', 'outside', 'over', 'past', 'since', 'through', 'throughout', 'to',
  'toward', 'towards', 'under', 'underneath', 'until', 'up', 'upon', 'via',
  'with', 'within', 'without', 'and', 'but', 'or', 'yet', 'if', 'because',
  'although', 'though', 'while', 'whereas', 'unless', 'whether', 'once',
  'whenever', 'wherever', 'however', 'therefore', 'thus', 'hence', 'am',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'do', 'does', 'did',
  'doing', 'have', 'has', 'had', 'having', 'will', 'would', 'shall',
  'should', 'can', 'could', 'may', 'might', 'must', 'ought', 'need', 'needs',
  'needed', 'i', 'me', 'myself', 'we', 'us', 'ourselves', 'you', 'yourself',
  'he', 'him', 'himself', 'she', 'hers', 'herself', 'it', 'itself', 'they',
  'them', 'themselves', 'happy', 'thanks', 'thank', 'please', 'sorry',
  'welcome', 'cheers', 'regards', 'best', 'warm', 'warmly', 'glad', 'pleased',
  'excited', 'appreciate', 'appreciated', 'congrats', 'congratulations',
  'sounds', 'sound', 'connect', 'connecting', 'connection', 'know', 'want',
  'love', 'hope', 'wish', 'think', 'guess', 'wonder', 'feel', 'seems',
  'seem', 'looked', 'look', 'looking', 'see', 'seen', 'saw', 'get', 'got',
  'getting', 'make', 'makes', 'made', 'making', 'take', 'takes', 'took',
  'taken', 'give', 'gives', 'gave', 'giving', 'go', 'goes', 'going', 'went',
  'gone', 'come', 'comes', 'came', 'coming', 'keep', 'kept', 'keeping',
  'put', 'puts', 'set', 'sets', 'try', 'tried', 'trying', 'call', 'calls',
  'called', 'send', 'sends', 'sent', 'sending', 'share', 'shares', 'shared',
  'sharing', 'start', 'starts', 'started', 'starting', 'begin', 'begins',
  'began', 'help', 'helps', 'helped', 'helping', 'mean', 'means', 'meant',
  'say', 'said', 'saying', 'tell', 'told', 'ask', 'asked', 'asking',
  'reply', 'replied', 'write', 'writes', 'wrote', 'written', 'writing',
  'read', 'reads', 'reading', 'talk', 'talks', 'talked', 'talking', 'walk',
  'walked', 'walking', 'hop', 'circle', 'touch', 'base', 'delve', 'synergy',
])

/** Verbs that assert an action but not the falsifiable content of a claim. */
const GENERIC_VERBS = new Set([
  'built', 'rebuild', 'rebuilt', 'build', 'builds', 'ship', 'ships',
  'shipped', 'shipping', 'deliver', 'delivers', 'delivered', 'delivering',
  'lead', 'leads', 'led', 'leading', 'manage', 'manages', 'managed',
  'managing', 'run', 'runs', 'ran', 'running', 'design', 'designed',
  'designing', 'implement', 'implemented', 'implementing', 'launch',
  'launched', 'launching', 'create', 'created', 'creating', 'migrate',
  'migrated', 'migrating', 'scale', 'scaled', 'scaling', 'grow', 'grows',
  'grew', 'grown', 'growing', 'cut', 'cuts', 'reduce', 'reduces', 'reduced',
  'reducing', 'increase', 'increases', 'increased', 'increasing', 'improve',
  'improves', 'improved', 'improving', 'develop', 'developed', 'developing',
  'architect', 'architected', 'own', 'owned', 'drive', 'drives', 'drove',
  'driven', 'automate', 'automated', 'automating', 'optimize', 'optimized',
  'optimizing', 'work', 'works', 'worked', 'working', 'specialize',
  'specialized', 'specialise', 'specialised', 'focus', 'focused', 'hire',
  'hires', 'hired', 'hiring', 'use', 'uses', 'used', 'using', 'serve',
  'serves', 'served', 'serving', 'partner', 'partnered', 'collaborate',
  'collaborated', 'integrate', 'integrates', 'integrated', 'support',
  'supports', 'supported', 'handle', 'handles', 'handled', 'sync', 'syncs',
  'offer', 'offers', 'offered', 'include', 'includes', 'included', 'provide',
  'provides', 'provided', 'enable', 'enables', 'enabled', 'allow', 'allows',
  'allowed', 'spend', 'spends', 'spent', 'buy', 'buys', 'sell', 'sells',
  'sold', 'win', 'wins', 'won', 'lose', 'lost', 'change', 'changes',
  'changed', 'move', 'moves', 'moved', 'build', 'making', 'doing',
])

/** Container nouns: they name the box, not the specific fact inside it. */
const GENERIC_NOUNS = new Set([
  'team', 'teams', 'company', 'companies', 'product', 'products', 'platform',
  'platforms', 'service', 'services', 'system', 'systems', 'tool', 'tools',
  'app', 'apps', 'application', 'applications', 'business', 'organisation',
  'organization', 'firm', 'side', 'work', 'stuff', 'thing', 'things', 'way',
  'part', 'parts', 'kind', 'sort', 'lot', 'lots', 'bit', 'piece', 'area',
  'areas', 'space', 'field', 'industry', 'market', 'portfolio', 'project',
  'projects', 'client', 'clients', 'customer', 'customers', 'user', 'users',
  'account', 'accounts', 'seat', 'seats', 'role', 'roles', 'position',
  'positions', 'opening', 'openings', 'feature', 'features', 'integration',
  'integrations', 'connector', 'connectors', 'solution', 'solutions',
  'offering', 'offerings', 'capability', 'capabilities', 'experience',
  'background', 'career', 'rate', 'rates', 'price', 'prices', 'pricing',
  'cost', 'costs', 'fee', 'fees', 'retainer', 'retainers', 'budget',
  'budgets', 'timeline', 'roadmap', 'engagement', 'deliverable',
  'deliverables', 'result', 'results', 'outcome', 'outcomes', 'impact',
])

/** Vague qualifiers: they make a claim softer, not more specific. */
const VAGUE = new Set([
  'similar', 'comparable', 'equivalent', 'various', 'several', 'multiple',
  'different', 'certain', 'particular', 'specific', 'relevant', 'related',
  'new', 'recent', 'current', 'existing', 'latest', 'live', 'real', 'actual',
  'true', 'false', 'potential', 'potential', 'possible', 'likely', 'key',
  'main', 'major', 'core', 'primary', 'secondary', 'various', 'other',
])

const HEDGE_RE =
  /\b(?:could|might|may|maybe|possibly|perhaps|potentially|probably|likely|one\s+possible|one\s+approach|an?\s+option|one\s+option|a\s+possible|i\s+think|i\s+believe|i\s+guess|would)\b/i

/** A sentence that is nothing but pleasantry is never a claim. */
const PLEASANTRY_RE =
  /^(?:happy\s+to\s+connect|thanks|thank\s+you|thank|cheers|sounds?\s+good|great|nice|perfect|got\s+it|noted|appreciate(?:\s+it)?|appreciated|good\s+to\s+(?:meet|connect|see)|pleased\s+to|great\s+to|glad\s+to|excited\s+to\s+connect|congrats|congratulations|regards|best\s+regards|warm\s+regards|talk\s+soon|look(?:ing)?\s+forward|let\s+me\s+know|happy\s+to\s+help|hope(?:fully)?|best|warmly)\b/i

const ACHIEVEMENT_VERBS = [
  'built', 'rebuilt', 'shipped', 'delivered', 'led', 'managed', 'ran',
  'designed', 'implemented', 'launched', 'created', 'migrated', 'scaled',
  'grew', 'cut', 'reduced', 'increased', 'improved', 'developed',
  'architected', 'owned', 'drove', 'automated', 'optimized', 'portfolio',
  'project', 'projects', 'client', 'clients', 'pipeline', 'pipelines',
  'product', 'products', 'platform', 'platforms',
].join('|')

interface Detector {
  category: ClaimCategory
  pattern: RegExp
}

/** A negated achievement is a disclaimer ("I have not built X"), not a claim. */
const NEGATION_RE = /\b(?:not|never|no longer|hardly|barely)\b|n['’]t/i

const CURRENCY =
  '[$€£]\\s?\\d+(?:[.,]\\d+)?(?:\\s?(?:k|m|bn|million|billion))?(?:\\s?\\/\\s?(?:month|mo|week|wk|day|hour|hr|year|yr|project|engagement|retainer))?'

const DETECTORS: Detector[] = [
  // Portfolio / sender experience: first-person achievement or ownership.
  {
    category: 'portfolio_achievement',
    pattern: new RegExp(
      `\\b(?:i|i'm|i've|i\\s+have|i\\s+had|my)\\b[^.!?\\n]{0,80}?\\b(?:${ACHIEVEMENT_VERBS})\\b[^.!?\\n]{0,80}`,
      'gi',
    ),
  },
  {
    category: 'technical_capability',
    pattern: new RegExp(
      `\\b(?:i|we)\\s+(?:work\\s+(?:with|in|on)|use|using|specialize\\s+in|specialise\\s+in|focus\\s+on|have\\s+experience\\s+(?:with|in)|built\\s+(?:with|on))\\b[^.!?\\n]{0,50}`,
      'gi',
    ),
  },
  {
    category: 'sender_experience',
    pattern: new RegExp(
      `\\b(?:i|i'm|i've|i\\s+have|my)\\b[^.!?\\n]{0,60}\\b(?:years?|decade|experience|background|career)\\b[^.!?\\n]{0,40}`,
      'gi',
    ),
  },
  // Recipient identity / activity.
  {
    category: 'recipient_identity',
    pattern: new RegExp(
      `\\byour\\s+(?:company|organisation|organization|firm)\\s+(?:is|are|was|were)\\b[^.!?\\n]{0,40}`,
      'gi',
    ),
  },
  {
    category: 'recipient_identity',
    pattern: /\byou(?:'re| are)\s+(?:a|an|the)?\s*(?:series\s+[a-z]|startup|scale-?up|enterprise)\b/gi,
  },
  {
    category: 'recipient_identity',
    pattern: /\b(?:series\s+[a-z]|pre-?seed|seed\s+stage|bootstrapped|profitable)\b/gi,
  },
  {
    category: 'recipient_activity',
    pattern: new RegExp(
      `\\byour\\s+(?:team|company|product|platform|app|service|api|integration|connector|feature|system|tool|offering|solution|engineers?|developers?|organisation|organization)\\b[^.!?\\n]{0,50}`,
      'gi',
    ),
  },
  {
    category: 'recipient_activity',
    pattern: new RegExp(
      `\\byou(?:'re| are|have|has)\\s+(?:building|shipping|launching|hiring|growing|scaling|running|using|migrating|moderni[sz]ing|working\\s+on|expanding|raising)\\b[^.!?\\n]{0,50}`,
      'gi',
    ),
  },
  // Product functionality.
  {
    category: 'product_functionality',
    pattern: new RegExp(
      `\\b(?:our|the|this)\\s+(?:product|platform|app|service|tool|api|integration|connector|feature|system|offering|solution)\\b[^.!?\\n]{0,50}\\b(?:does|supports?|integrates?|connects?|works?|handles?|manages?|automates?|syncs?|runs?|ships?|offers?|includes?|provides?|enables?|allows?|uses?|is|built\\s+on|powered\\s+by)\\b`,
      'gi',
    ),
  },
  // Commercial promises.
  {
    category: 'commercial_promise',
    pattern: new RegExp(
      `\\b(?:guarantee[sd]?|promise[sd]?|assure[sd]?|commit(?:ted|ment)?|ensure[sd]?)\\b[^.!?\\n]{0,40}`,
      'gi',
    ),
  },
  {
    category: 'commercial_promise',
    pattern: new RegExp(
      `\\b(?:you(?:'ll| will)|we(?:'ll| will))\\s+(?:save|cut|reduce|double|grow|increase|see|get|make|ship|deliver|match|beat)\\b[^.!?\\n]{0,30}`,
      'gi',
    ),
  },
  // Pricing / budget.
  { category: 'pricing', pattern: new RegExp(CURRENCY, 'gi') },
  {
    category: 'pricing',
    pattern: new RegExp(
      `\\b(?:rates?|prices?|pricing|costs?|fees?|retainers?)\\b[^.!?\\n]{0,20}\\b(?:start(?:ing)?\\s+(?:at|from)?|of|is|are|at|from|around|about)?\\s*${QUANTITY}\\b`,
      'gi',
    ),
  },
  {
    category: 'budget',
    pattern: new RegExp(
      `\\b(?:your\\s+budget|budget\\s+(?:is|of|around|about|~)\\s*${QUANTITY}|have\\s+(?:some\\s+)?budget|spend\\s+${QUANTITY})\\b`,
      'gi',
    ),
  },
  // Timelines and quantities.
  {
    category: 'timeline',
    pattern: new RegExp(
      `\\b(?:deliver|delivery|ship|launch|go\\s+live|complete|finish|timeline|turnaround|roll\\s?out|migrate|migration|implement|build)\\b[^.!?\\n]{0,35}\\b(?:in|within|after|by|over|under|about|around)?\\s*${QUANTITY}\\s*(?:weeks?|months?|days?|years?|hours?|minutes?)\\b`,
      'gi',
    ),
  },
  {
    category: 'timeline',
    pattern: new RegExp(`\\b${QUANTITY}\\s*(?:weeks?|months?|days?|years?|hours?|minutes?)\\b`, 'gi'),
  },
  {
    category: 'timeline',
    pattern: /\b(?:q[1-4]|quarter\s+(?:[1-4]|one|two|three|four))(?:\s*(?:of\s*)?\d{4})?\b/gi,
  },
  {
    category: 'customer_count',
    pattern: new RegExp(
      `\\b${QUANTITY}\\s*(?:clients?|customers?|users?|companies|accounts?|seats?)\\b`,
      'gi',
    ),
  },
  {
    category: 'customer_count',
    pattern: new RegExp(
      `\\b(?:clients?|customers?|users?|companies|accounts?|seats?)\\s+(?:of\\s+)?${QUANTITY}\\b`,
      'gi',
    ),
  },
  {
    category: 'quantified',
    pattern: new RegExp(`\\b${QUANTITY}\\s*(?:%|percent|x|times)\\b`, 'gi'),
  },
  {
    category: 'quantified',
    pattern: new RegExp(`\\bteam\\s+of\\s+${QUANTITY}\\b`, 'gi'),
  },
]

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function toNumeric(term: string): string | null {
  if (/^\d/.test(term)) return term
  return NUMBER_WORDS[term] ?? null
}

function termsFrom(text: string): string[] {
  const normalized = normalizeText(text)
  if (!normalized) return []
  const seen = new Set<string>()
  const terms: string[] = []
  for (const token of normalized.split(' ')) {
    if (!token) continue
    if (/^\d/.test(token)) {
      if (!seen.has(token)) {
        seen.add(token)
        terms.push(token)
      }
      continue
    }
    if (token.length < 3) continue
    if (STOPWORDS.has(token) || GENERIC_VERBS.has(token)) continue
    if (GENERIC_NOUNS.has(token) || VAGUE.has(token)) continue
    if (!seen.has(token)) {
      seen.add(token)
      terms.push(token)
    }
  }
  return terms
}

function splitSentences(text: string): string[] {
  return (text.match(/[^.!?\n]+[.!?]?/g) ?? [])
    .map((sentence) => sentence.trim())
    .filter(Boolean)
}

/**
 * Extract every consequential claim in the draft. Conversation (pleasantry,
 * questions) is skipped, so the result contains only falsifiable statements.
 */
export function extractConsequentialClaims(text: string): ConsequentialClaim[] {
  const claims: ConsequentialClaim[] = []
  const seen = new Set<string>()
  for (const sentence of splitSentences(text)) {
    if (sentence.includes('?')) continue
    if (PLEASANTRY_RE.test(sentence)) continue
    for (const detector of DETECTORS) {
      const matches = sentence.match(detector.pattern) ?? []
      for (const match of matches) {
        const excerpt = match.trim()
        if (!excerpt) continue
        if (NEGATION_RE.test(excerpt)) continue
        const key = excerpt.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        claims.push({
          category: detector.category,
          excerpt,
          terms: termsFrom(excerpt),
          hedged: HEDGE_RE.test(sentence),
        })
      }
    }
  }
  return claims
}

/** True when `term` appears in the normalized evidence as a whole word/phrase. */
function termPresent(haystack: string, term: string): boolean {
  const normalized = normalizeText(term)
  if (!normalized) return true
  if (new RegExp(`(?:^|\\s)${escapeRegExp(normalized)}(?:\\s|$)`).test(haystack)) {
    return true
  }
  const numeric = toNumeric(normalized)
  if (numeric && numeric !== normalized) {
    return new RegExp(`(?:^|\\s)${escapeRegExp(numeric)}(?:\\s|$)`).test(haystack)
  }
  return false
}

/** Vague sender/capability phrasing a corrective pass can repair; everything else is critical. */
const MINOR_CATEGORIES: ReadonlySet<ClaimCategory> = new Set<ClaimCategory>([
  'sender_experience', 'technical_capability',
])

/**
 * Verify every consequential claim against the approved evidence. Abstains
 * (empty result) when no evidence was supplied — the gate never invents a
 * violation it cannot prove.
 */
export function verifyClaims(text: string, input: ClaimGroundingInput = {}): ClaimVerification {
  const empty: ClaimVerification = {
    supported: [], unsupported: [], unverifiable: [], unsupportedCritical: [], unsupportedMinor: [],
  }
  const evidence = [...(input.grounding ?? []), ...(input.approvedClaims ?? [])].filter(
    (value): value is string => typeof value === 'string' && value.trim().length > 0,
  )
  if (evidence.length === 0) return empty

  const haystack = normalizeText(evidence.join(' \n ')).replace(
    /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)\b/g,
    (word) => NUMBER_WORDS[word],
  )

  const entries: Array<{ excerpt: string; verdict: 'supported' | 'unsupported' | 'unverifiable'; critical: boolean }> = []
  for (const claim of extractConsequentialClaims(text)) {
    const verdict: 'supported' | 'unsupported' | 'unverifiable' = claim.hedged
      ? 'unverifiable'
      : claim.terms.every((term) => termPresent(haystack, term))
        ? 'supported'
        : 'unsupported'
    entries.push({ excerpt: claim.excerpt, verdict, critical: !MINOR_CATEGORIES.has(claim.category) })
  }

  // Keep the widest span when one match sits inside another: the longer
  // excerpt is the actionable one, and the narrow one adds nothing.
  const kept = [...entries]
    .sort((a, b) => b.excerpt.length - a.excerpt.length)
    .filter((entry, index, all) => {
      const lower = entry.excerpt.toLowerCase()
      return !all
        .slice(0, index)
        .some((prior) => prior.excerpt.toLowerCase().includes(lower))
    })
  const result: ClaimVerification = { ...empty }
  for (const entry of kept) {
    result[entry.verdict].push(entry.excerpt)
    if (entry.verdict !== 'unsupported') continue
    if (entry.critical) result.unsupportedCritical.push(entry.excerpt)
    else result.unsupportedMinor.push(entry.excerpt)
  }
  return result
}
