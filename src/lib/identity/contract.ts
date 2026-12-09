/**
 * Canonical identity contract.
 *
 * One shape for the two identities a message involves: who receives it and who
 * sends it. Recipient resolution reads ONLY recipient fields — a sender name is
 * never a source for a recipient name, so a draft can never open with the
 * sender's own name. Everything here is pure and deterministic.
 */
import { recipientFirstName } from './greeting'

export interface RecipientIdentity {
  fullName: string | null
  preferredFirst: string | null
  company: string | null
  role: string | null
}

export interface SendingIdentity {
  profileId: string | null
  displayName: string | null
  bdRepId: string | null
  /** The account/organization this sending identity belongs to. */
  account: string | null
  platform: string | null
}

/**
 * Recipient fields as they arrive from a lead, an extraction, or a generation
 * target. Every field is optional so each surface can pass what it has.
 */
export interface RecipientIdentityInput {
  contactName?: string | null
  company?: string | null
  contactTitle?: string | null
  extractedName?: string | null
  extractedTitle?: string | null
  extractedCompany?: string | null
}

export interface SendingIdentityInput {
  profileId?: string | null
  displayName?: string | null
  bdRepId?: string | null
  account?: string | null
  organizationId?: string | null
  platform?: string | null
}

function firstString(...values: Array<string | null | undefined>): string | null {
  for (const value of values) {
    const trimmed = value?.trim()
    if (trimmed) return trimmed
  }
  return null
}

/**
 * Resolve the recipient from recipient-owned fields only. `preferredFirst` is
 * null when the name is unknown, ambiguous, or an initial — callers must omit
 * the salutation rather than guess.
 */
export function resolveRecipientIdentity(
  lead: RecipientIdentityInput | null | undefined,
): RecipientIdentity {
  const fullName = firstString(lead?.extractedName, lead?.contactName)
  return {
    fullName,
    preferredFirst: recipientFirstName(fullName),
    company: firstString(lead?.extractedCompany, lead?.company),
    role: firstString(lead?.extractedTitle, lead?.contactTitle),
  }
}

/** Resolve the sending identity. Never reads a recipient field. */
export function resolveSendingIdentity(
  input: SendingIdentityInput | null | undefined,
): SendingIdentity {
  return {
    profileId: input?.profileId ?? null,
    displayName: input?.displayName ?? null,
    bdRepId: input?.bdRepId ?? null,
    account: firstString(input?.account, input?.organizationId),
    platform: input?.platform ?? null,
  }
}
