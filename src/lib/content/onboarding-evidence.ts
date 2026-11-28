import type { ExtractedIdentity } from '@/lib/content/onboarding-extract'

/**
 * Evidence gate for imported professional facts.
 *
 * Every employer, title, date, metric, achievement and story read out of a
 * CV/LinkedIn/writing sample is a claim about a real person. Nothing from an
 * import reaches research or generated text until the user has explicitly
 * approved, corrected or rejected it. Facts without a decision are treated as
 * rejected (`pending`), so an omitted manifest can never leak.
 */

export type EvidenceStatus = 'approved' | 'corrected' | 'rejected'

export interface EvidenceDecision {
  status: EvidenceStatus
  /** Replacement text, required when status is `corrected`. */
  value?: string
  /** Confirmed true, but excluded from generated text. */
  private?: boolean
}

export type EvidenceApprovals = Record<string, EvidenceDecision>

export type EvidenceKind =
  | 'role'
  | 'seniority'
  | 'company'
  | 'industry'
  | 'technology'
  | 'expertise'
  | 'opinion'
  | 'project'
  | 'experience'
  | 'achievement'
  | 'metric'
  | 'date'

export interface EvidenceFact {
  id: string
  kind: EvidenceKind
  label: string
  value: string
  /** Verbatim snippet from the source, when the extractor had one. */
  quote?: string
  /** True when the value was inferred from a role instead of read from the text. */
  inferred: boolean
}

export type EvidenceIdentity = Partial<ExtractedIdentity> & { rawText?: string }

export interface EvidenceReview {
  /** Identity with unapproved, rejected and private facts removed/corrected. */
  identity: ExtractedIdentity
  facts: EvidenceFact[]
  /** Approved but marked "keep private": returned for the ledger, never written. */
  privateFacts: EvidenceFact[]
  /** Facts with no decision yet. Empty is the only shippable state. */
  pending: EvidenceFact[]
}

export function factId(kind: EvidenceKind, value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return `${kind}:${slug || 'unnamed'}`
}

/** Turn an extracted identity into the flat list of claims the user must rule on. */
export function collectEvidenceFacts(identity: EvidenceIdentity): EvidenceFact[] {
  const facts: EvidenceFact[] = []
  const seen = new Map<string, number>()
  const push = (
    kind: EvidenceKind,
    label: string,
    value: string,
    opts: { quote?: string; inferred?: boolean } = {},
  ) => {
    const trimmed = value.trim()
    if (!trimmed) return
    let id = factId(kind, trimmed)
    const n = seen.get(id) ?? 0
    seen.set(id, n + 1)
    if (n > 0) id = `${id}:${n}`
    facts.push({ id, kind, label, value: trimmed, quote: opts.quote, inferred: opts.inferred ?? false })
  }

  push('role', 'Current role', identity.role ?? '')
  push('seniority', 'Seniority', identity.seniority ?? '', { inferred: true })
  push('company', 'Current company', identity.company ?? '')
  for (const industry of identity.industries ?? []) push('industry', 'Industry', industry)
  for (const technology of identity.technologies ?? []) push('technology', 'Technology', technology)
  for (const area of identity.expertise ?? []) {
    push('expertise', 'Expertise', area.area, {
      quote: area.evidence || undefined,
      inferred: isInferred(area.evidence),
    })
  }
  for (const opinion of identity.opinions ?? []) {
    push('opinion', 'Opinion', opinion.belief, {
      inferred: opinion.source === 'inference' || !opinion.evidence,
    })
  }
  for (const project of identity.projects ?? []) {
    push('project', 'Project', project.name, project.description ? { quote: project.description } : {})
    if (project.outcome.trim()) push('achievement', 'Project outcome', project.outcome)
  }
  for (const experience of identity.experiences ?? []) {
    const success = experience.type === 'success'
    push(success ? 'achievement' : 'experience', success ? 'Achievement' : 'Experience', experience.description, {
      quote: experience.lesson || undefined,
    })
  }

  for (const claim of claimCandidates(identity)) {
    push(claim.kind, claim.kind === 'metric' ? 'Metric' : 'Date', claim.value, { quote: claim.quote })
  }
  return facts
}

/**
 * Apply the user's rulings. Unknown decision ids are inert; only facts derived
 * from the identity itself can survive, so a forged manifest cannot inject one.
 */
export function applyEvidenceApprovals(
  identity: EvidenceIdentity,
  approvals: EvidenceApprovals,
): EvidenceReview {
  const facts = collectEvidenceFacts(identity)
  const kept: Array<{ original: EvidenceFact; value: string }> = []
  const privateFacts: EvidenceFact[] = []
  const pending: EvidenceFact[] = []

  for (const fact of facts) {
    const decision = approvals[fact.id]
    if (!decision) {
      pending.push(fact)
      continue
    }
    if (decision.status === 'rejected') continue
    const value = decision.status === 'corrected' ? (decision.value ?? '').trim() : fact.value
    if (!value) continue
    if (decision.private) privateFacts.push({ ...fact, value })
    else kept.push({ original: fact, value })
  }

  return {
    identity: rebuildIdentity(identity, kept),
    facts,
    privateFacts,
    pending,
  }
}

function rebuildIdentity(
  source: EvidenceIdentity,
  kept: Array<{ original: EvidenceFact; value: string }>,
): ExtractedIdentity {
  const values = new Map<EvidenceKind, string[]>()
  // Keyed by the ORIGINAL extracted text so a correction still matches its item.
  const resolved = new Map<string, string>()
  for (const { original, value } of kept) {
    const list = values.get(original.kind) ?? []
    if (!list.includes(value)) list.push(value)
    values.set(original.kind, list)
    resolved.set(`${original.kind}:${original.value}`, value)
  }
  const first = (kind: EvidenceKind) => values.get(kind)?.[0] ?? ''
  const has = (kind: EvidenceKind, value: string) => resolved.has(`${kind}:${value}`)
  const corrected = (kind: EvidenceKind, value: string) => resolved.get(`${kind}:${value}`) ?? value

  return {
    role: first('role'),
    seniority: first('seniority'),
    company: first('company'),
    industries: values.get('industry') ?? [],
    expertise: (source.expertise ?? [])
      .filter((e) => has('expertise', e.area))
      .map((e) => ({ ...e, area: corrected('expertise', e.area) })),
    opinions: (source.opinions ?? [])
      .filter((o) => has('opinion', o.belief))
      .map((o) => ({ ...o, belief: corrected('opinion', o.belief) })),
    projects: (source.projects ?? [])
      .filter((p) => has('project', p.name))
      .map((p) => ({ ...p, name: corrected('project', p.name) })),
    experiences: (source.experiences ?? [])
      .filter((e) => has('experience', e.description) || has('achievement', e.description))
      .map((e) => ({
        ...e,
        description: corrected(has('experience', e.description) ? 'experience' : 'achievement', e.description),
      })),
    technologies: values.get('technology') ?? [],
    audiences: source.audiences ?? [],
    territories: source.territories ?? [],
    contentGoals: source.contentGoals ?? [],
    rawText: source.rawText ?? '',
  }
}

/** Numbers and years worth confirming — never silently trusted. */
function claimCandidates(identity: EvidenceIdentity): Array<{ kind: 'metric' | 'date'; value: string; quote: string }> {
  const text = [
    identity.rawText ?? '',
    ...(identity.projects ?? []).flatMap((p) => [p.description, p.outcome]),
    ...(identity.experiences ?? []).map((e) => e.description),
  ].join('. ')

  const candidates: Array<{ kind: 'metric' | 'date'; value: string; quote: string }> = []
  const seen = new Set<string>()
  const metric = /(\d[\d,.]*\s?(?:%|x|k|m|bn|users|customers|clients|people|engineers|teams|repos|deploys|ARR|MRR|hours|days|months|years))\b/i
  const year = /\b((?:19|20)\d{2})\b/
  for (const sentence of text.split(/[.\n]+/)) {
    const trimmed = sentence.trim()
    if (trimmed.length < 8) continue
    for (const [pattern, kind] of [[metric, 'metric'], [year, 'date']] as const) {
      const match = trimmed.match(pattern)
      if (!match) continue
      const value = match[1].trim()
      const key = `${kind}:${value}`
      if (seen.has(key)) continue
      seen.add(key)
      candidates.push({ kind, value, quote: trimmed.slice(0, 160) })
    }
    if (candidates.length >= 8) break
  }
  return candidates
}

function isInferred(evidence: string): boolean {
  return /infer|detected in profile/i.test(evidence)
}

/** Topics the persona must never write about. User-authored, so never gated. */
export function normalizeTopicsToAvoid(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') continue
    const topic = item.trim()
    if (topic) seen.add(topic)
    if (seen.size >= 20) break
  }
  return [...seen]
}

export function isEvidenceApprovals(value: unknown): value is EvidenceApprovals {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/* ------------------------------------------------------------------ *
 * Resume: wizard drafts live in localStorage under one documented key.
 * Shape is versioned so a schema change can invalidate old drafts.
 * ------------------------------------------------------------------ */

export const ONBOARDING_DRAFT_VERSION = 3
export const ONBOARDING_DRAFT_STORAGE_KEY = 'studio-onboarding-v3'

export interface OnboardingDraft {
  version: number
  step: string
  state: Record<string, unknown>
  savedAt: string
}

/** Structural subset of Storage, so tests can pass a memory double. */
export interface DraftStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export function loadOnboardingDraft(
  storage: DraftStorage,
  key: string = ONBOARDING_DRAFT_STORAGE_KEY,
): OnboardingDraft | null {
  try {
    const raw = storage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<OnboardingDraft>
    if (parsed.version !== ONBOARDING_DRAFT_VERSION) return null
    if (typeof parsed.step !== 'string' || !parsed.state || typeof parsed.state !== 'object') return null
    return {
      version: ONBOARDING_DRAFT_VERSION,
      step: parsed.step,
      state: parsed.state as Record<string, unknown>,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
    }
  } catch {
    return null
  }
}

export function saveOnboardingDraft(
  storage: DraftStorage,
  draft: { step: string; state: object },
  key: string = ONBOARDING_DRAFT_STORAGE_KEY,
): void {
  const payload: OnboardingDraft = {
    version: ONBOARDING_DRAFT_VERSION,
    step: draft.step,
    state: draft.state as Record<string, unknown>,
    savedAt: new Date().toISOString(),
  }
  storage.setItem(key, JSON.stringify(payload))
}

export function clearOnboardingDraft(
  storage: DraftStorage,
  key: string = ONBOARDING_DRAFT_STORAGE_KEY,
): void {
  storage.removeItem(key)
}
