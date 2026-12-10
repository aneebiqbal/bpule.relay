/**
 * Identity-correction proposals.
 *
 * A prospect sometimes corrects the stored identity in a reply ("Acme Ventures
 * is not my startup", "my name is …"). The correction is evidence, not an instruction
 * to silently overwrite: this module turns the message into a reviewable
 * proposal with the exact field, the stated value and the caches a human must
 * invalidate when they apply it. Ambiguous or non-Latin replacements are
 * flagged `appliable: false` — a human decides, the machine never guesses.
 */
import { classifyContactName } from './audit'

export type IdentityCorrectionField = 'company' | 'contactName' | 'contactTitle'
export type IdentityCorrectionAction = 'replace' | 'clear' | 'review'
export type IdentityCacheTarget = 'research' | 'score' | 'brief' | 'draft'

export interface IdentityCorrectionProposal {
  field: IdentityCorrectionField
  action: IdentityCorrectionAction
  /** The stored value being corrected. */
  current: string | null
  /** The value the client stated; null when they only denied the stored one. */
  proposed: string | null
  reasons: string[]
  confidence: number
  /** False when a human must confirm the value before anything is written. */
  appliable: boolean
  evidence: { message: string; phrase: string; turnId: string | null }
  invalidate: IdentityCacheTarget[]
}

export interface IdentityCorrectionLead {
  company?: string | null
  contactName?: string | null
  contactTitle?: string | null
}

// Case-sensitive on purpose: the company token must start uppercase, so a
// lowercase lead-in ("because Acme Ventures is not my startup") is not swallowed.
const COMPANY_DENIAL_RE =
  /\b([A-Z][\w&.'’-]*(?:\s+[A-Za-z][\w&.'’-]*){0,3})\s+is\s+(?:not|never)\s+(?:my|our)\s+(?:startup|company|business|firm|organisation|organization)\b/
const COMPANY_AFFILIATION_DENIAL_RE =
  /\b(?:[Ii]\s+(?:do\s?not|don'?t)\s+work\s+(?:at|for)|[Ii]'?m\s+not\s+(?:with|at|from))\s+([A-Z][\w&.'’-]*(?:\s+[A-Za-z][\w&.'’-]*){0,3})/
const NAME_START = String.raw`\p{L}`
const NAME_SEQ = String.raw`${NAME_START}[\p{L}'’.-]*(?:\s+${NAME_START}[\p{L}'’.-]*){0,2}`
const NAME_CORRECTION_RE = new RegExp(String.raw`\b(?:my name is|call me)\s+(${NAME_SEQ})`, 'u')
const NAME_STOPWORDS = new Set(['not', 'no', 'the', 'a', 'an', 'actually', 'really', 'sorry', 'sir', 'madam', 'there', 'so', 'very'])
const ROLE_DENIAL_RE =
  /\b(?:i'?m|i\s+am)\s+not\s+(?:the\s+)?(?:a\s+)?(?:founder|co-?founder|ceo|cto|cfo|coo|chief|officer|director|manager|owner|president|recruiter)\b/i
const ROLE_CORRECTION_RE =
  /\bmy role is\s+([A-Za-z][\w&/'’.-]*(?:\s+[A-Za-z][\w&/'’.-]*){0,4})/i

const INVALIDATE_ALL: IdentityCacheTarget[] = ['research', 'score', 'brief', 'draft']

function normalize(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim()
}

/** Same name ignoring case/whitespace, or one containing the other. */
function sameName(a: string, b: string): boolean {
  const left = normalize(a)
  const right = normalize(b)
  return left === right || left.includes(right) || right.includes(left)
}

function proposal(
  field: IdentityCorrectionField,
  action: IdentityCorrectionAction,
  current: string | null,
  proposed: string | null,
  reasons: string[],
  confidence: number,
  appliable: boolean,
  evidence: IdentityCorrectionProposal['evidence'],
): IdentityCorrectionProposal {
  return { field, action, current, proposed, reasons, confidence, appliable, evidence, invalidate: INVALIDATE_ALL }
}

/**
 * Read one client message for an explicit correction of the stored identity.
 * Returns null for ordinary replies — a proposal is only made when the client
 * named the field they were correcting.
 */
export function detectIdentityCorrection(
  message: string,
  lead: IdentityCorrectionLead | null | undefined,
  turnId: string | null = null,
): IdentityCorrectionProposal | null {
  const text = String(message ?? '').trim()
  if (!text || !lead) return null
  const evidence = { message: text, phrase: '', turnId }

  const companyMatch = text.match(COMPANY_DENIAL_RE) ?? text.match(COMPANY_AFFILIATION_DENIAL_RE)
  if (companyMatch?.[1] && lead.company && sameName(companyMatch[1], lead.company)) {
    evidence.phrase = companyMatch[0]
    // A denial names the wrong premise but not the right one: a human must
    // supply the replacement, so this is never auto-applied.
    return proposal('company', 'review', lead.company, null, ['company_denied'], 0.9, false, evidence)
  }

  const nameMatch = text.match(NAME_CORRECTION_RE)
  const proposedName = nameMatch?.[1]?.trim()
  if (proposedName && !NAME_STOPWORDS.has(proposedName.toLowerCase())) {
    if (!lead.contactName || !sameName(proposedName, lead.contactName)) {
      const audit = classifyContactName(proposedName)
      const appliable = audit.kind === 'person'
      evidence.phrase = nameMatch?.[0] ?? proposedName
      return proposal(
        'contactName',
        'replace',
        lead.contactName ?? null,
        proposedName,
        appliable ? ['name_corrected'] : [`proposed_${audit.kind}`],
        appliable ? 0.85 : 0.5,
        appliable,
        evidence,
      )
    }
  }

  const roleMatch = text.match(ROLE_CORRECTION_RE)
  if (roleMatch?.[1]) {
    const proposed = roleMatch[1].trim()
    const audit = classifyContactName(proposed)
    const appliable = !['email', 'handle', 'headline'].includes(audit.kind) && proposed.length <= 80
    evidence.phrase = roleMatch[0]
    return proposal(
      'contactTitle',
      'replace',
      lead.contactTitle ?? null,
      proposed,
      appliable ? ['role_corrected'] : [`proposed_${audit.kind}`],
      appliable ? 0.8 : 0.5,
      appliable,
      evidence,
    )
  }

  if (ROLE_DENIAL_RE.test(text)) {
    evidence.phrase = text.match(ROLE_DENIAL_RE)?.[0] ?? text
    return proposal('contactTitle', 'clear', lead.contactTitle ?? null, null, ['role_denied'], 0.8, true, evidence)
  }

  return null
}

/**
 * Narrow invalidation for an applied identity correction: the cached draft and
 * the conversation memory were derived from the old identity. Research and
 * qualification scores are invalidated by `updateLeadIdentity`, which owns the
 * lead row.
 */
export async function invalidateIdentityCaches(store: {
  upsertConversationState(input: {
    leadId: string
    composerDraft?: null
    memory?: null
  }): Promise<unknown>
}, leadId: string): Promise<void> {
  await store.upsertConversationState({ leadId, composerDraft: null, memory: null })
}
