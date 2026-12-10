/**
 * Deterministic identity audit for stored contact names.
 *
 * `leads.contact_name` is frequently not a person: a company, an email, a
 * Telegram handle or a scraped headline. Taking the first token of those as a
 * first name produces "Hi Lime" or "Hi info@…". This classifier flags the
 * shape without guessing. Non-Latin names (Arabic/Cyrillic/CJK) are never
 * transliterated — they resolve to `ambiguous` and the salutation is omitted.
 *
 * Pure and deterministic: the same input always yields the same verdict.
 */
import { COMPANY_MARKER_RE, recipientFirstName } from './greeting'

export type ContactNameKind =
  | 'person'
  | 'company'
  | 'email'
  | 'handle'
  | 'headline'
  | 'sender-name'
  | 'ambiguous'

export interface ContactNameAudit {
  kind: ContactNameKind
  /** Machine-readable why: email_syntax, non_latin_script, company_marker, … */
  reasons: string[]
  /** 0–1. Low confidence never authorises a salutation. */
  confidence: number
  /** The salutation-safe first name, or null when the salutation must be omitted. */
  preferredFirst: string | null
}

export interface ContactNameContext {
  /** The sending rep's name. A stored contact name equal to it is a contamination. */
  senderName?: string | null
  /** The lead's stored company. A contact name identical to it is a company. */
  company?: string | null
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/
const HANDLE_RE = /(?:^|\s)(?:@[\w.-]{2,}|(?:t\.me|telegram\.me)\/[\w.-]+)/i
const URL_RE = /https?:\/\/\S+/i
const NON_LATIN_RE =
  /[\p{Script=Arabic}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const HEADLINE_SEPARATOR_RE = /\s[|•·]\s|\s[–—]\s|\s-\s|-\s/
const HEADLINE_VERB_RE = /(?:^|\s)(?:i am|i'm|i help|we are|we're|we help|building|helping|scaling|leading)\b/i
const LOCATION_RE = /\b(?:area|metropolitan|region|province|state|country|city|greater)\b/i

function normalize(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim()
}

/** All-caps scrapes ("TO KILL THESE NEO LIBERAL MODELS…") are headlines, not names. */
function isAllCapsHeadline(value: string, tokens: string[]): boolean {
  const letters = value.replace(/[^A-Za-z]/g, '')
  return letters.length >= 8 && letters === letters.toUpperCase() && tokens.length >= 3
}

/**
 * Classify one stored contact name. `preferredFirst` is non-null only for the
 * `person` kind, so a caller can omit the salutation for everything else.
 */
export function classifyContactName(
  raw: string | null | undefined,
  context: ContactNameContext = {},
): ContactNameAudit {
  const value = String(raw ?? '').trim()
  if (!value) return { kind: 'ambiguous', reasons: ['empty'], confidence: 1, preferredFirst: null }

  if (EMAIL_RE.test(value)) {
    return { kind: 'email', reasons: ['email_syntax'], confidence: 0.99, preferredFirst: null }
  }
  if (HANDLE_RE.test(value)) {
    return { kind: 'handle', reasons: ['handle_syntax'], confidence: 0.95, preferredFirst: null }
  }
  // Never invent a transliteration: a non-Latin name is ambiguous, not a guess.
  if (NON_LATIN_RE.test(value)) {
    return { kind: 'ambiguous', reasons: ['non_latin_script'], confidence: 0.6, preferredFirst: null }
  }

  const tokens = value.split(/\s+/).filter(Boolean)
  if (
    HEADLINE_SEPARATOR_RE.test(value)
    || HEADLINE_VERB_RE.test(value)
    || URL_RE.test(value)
    || LOCATION_RE.test(value)
    || isAllCapsHeadline(value, tokens)
    || (value.length > 40 && /[A-Z]{4,}/.test(value))
  ) {
    return { kind: 'headline', reasons: ['headline_marker'], confidence: 0.85, preferredFirst: null }
  }

  const company = context.company?.trim()
  if (company && normalize(value) === normalize(company)) {
    return { kind: 'company', reasons: ['matches_company'], confidence: 0.95, preferredFirst: null }
  }

  const sender = context.senderName?.trim()
  if (sender && normalize(value) === normalize(sender)) {
    return { kind: 'sender-name', reasons: ['matches_sender_name'], confidence: 0.9, preferredFirst: null }
  }

  if (tokens.some((token) => COMPANY_MARKER_RE.test(token.replace(/[^A-Za-z.\-]/g, '')))) {
    return { kind: 'company', reasons: ['company_marker'], confidence: 0.9, preferredFirst: null }
  }

  const preferredFirst = recipientFirstName(value)
  if (preferredFirst) {
    return {
      kind: 'person',
      reasons: ['name_token', ...(tokens.length < 2 ? ['single_token'] : [])],
      confidence: tokens.length < 2 ? 0.6 : 0.9,
      preferredFirst,
    }
  }

  return { kind: 'ambiguous', reasons: ['unknown_format'], confidence: 0.4, preferredFirst: null }
}
