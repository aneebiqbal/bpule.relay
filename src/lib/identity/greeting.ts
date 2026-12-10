/**
 * Greeting vocabulary and recipient-name rules.
 *
 * A style card stores a bare greeting word ("Hi"), never "Hi <name>". The
 * recipient's first name is applied only at drafting time, from the canonical
 * recipient identity — never from the sender.
 */
import type { RecipientIdentity } from './contract'

const GREETING_RE =
  /^(hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day)|hallo|hola|bonjour|salut)\b/i

const ADDRESSEE_WORDS = new Set([
  'team', 'there', 'all', 'everyone', 'everybody', 'folks', 'guys', 'people',
  'sir', 'madam', "ma'am", 'friends', 'colleagues',
])

const HONORIFIC_RE =
  /^(?:mr|mrs|ms|miss|mx|dr|prof|professor|sir|madam|sheikh|shaikh|haji|hajji|sayyid)\.?$/i

const NAME_TOKEN_RE = /^[\p{L}][\p{L}'’.-]*$/u
const PARTICLE_RE =
  /^(?:de|da|di|dos|du|del|della|delle|la|le|van|von|der|den|bin|ben|al|el|san|santa|ter|ten|st\.?)$/i
/**
 * Stored "contact names" are frequently not a person: an email, a Telegram
 * handle, a company or a scraped headline. Treating the first token of those as
 * a first name would make the guard rewrite a correct greeting into a wrong one
 * ("Hi Wendy" → "Hi Lime" for a lead stored as "Lime Recruit LLC"), so they must
 * resolve to null and the salutation is omitted instead.
 */
const CONTACT_NOISE_RE = /[@:]/u
export const COMPANY_MARKER_RE =
  /^(?:llc|inc|incorporated|ltd|limited|gmbh|corp|corporation|co|company|group|holdings?|ventures?|capital|labs?|technolog(?:y|ies)|solutions?|services?|studio|agenc(?:y|ies)|consulting|partners?|associates|enterprises?|industries|systems?|software|recruit(?:er|ers|ing|ment)?|staffing|talent|search|sarl|plc|bv|nv|oy|ab|as|profits?|university|universidad|college|institute|academy|association|foundation|ministry|government)$/i

/** Suffixes that follow a full name ("Pellegrino, PhD"), never a given name. */
const CREDENTIAL_RE = /^(?:phd|md|jd|dds|dvm|esq|mba|cpa|rn|jr|sr|ii|iii|iv|v)\.?$/i
const ROLE_WORD_RE =
  /\b(founder|co-?founder|ceo|cto|cfo|coo|chief|officer|vp|vice\s+president|head|director|manager|lead|owner|president|engineer|developer|architect|recruiter|rekruter(?:ka)?|headhunter|sourcer|consultant|partner|managing)\b/i

/** Reduce any greeting string to a bare greeting word. Unknown input → "Hi". */
export function normalizeGreetingWord(raw: string | null | undefined): string {
  const text = (raw ?? '').trim()
  if (!text) return 'Hi'
  const match = text.match(GREETING_RE)
  if (!match) return 'Hi'
  const word = match[1].toLowerCase().replace(/\s+/g, ' ')
  return word.charAt(0).toUpperCase() + word.slice(1)
}

/**
 * The recipient's preferred first name, or null when it cannot be stated
 * confidently. Compound ("Jean-Luc"), apostrophied ("O'Brien"), accented
 * ("José") and comma-form ("Smith, John") names resolve; initials and
 * particle-first names are ambiguous and return null.
 */
export function recipientFirstName(fullName: string | null | undefined): string | null {
  let raw = (fullName ?? '').trim()
  if (!raw) return null
  const comma = raw.lastIndexOf(',')
  if (comma >= 0) {
    // "Smith, John" is a given name; "Pellegrino, PhD" is a credential and the
    // given name is before the comma.
    const after = raw.slice(comma + 1).trim()
    raw = CREDENTIAL_RE.test(after) ? raw.slice(0, comma).trim() : after
  }
  if (!raw) return null
  if (CONTACT_NOISE_RE.test(raw)) return null

  const tokens = raw.split(/\s+/).filter(Boolean)
  if (tokens.some((token) => COMPANY_MARKER_RE.test(token.replace(/[^A-Za-z.\-]/g, '')))) return null
  let index = 0
  while (index < tokens.length && HONORIFIC_RE.test(tokens[index])) index++
  if (index >= tokens.length) return null

  const first = tokens[index].replace(/^['’-]+|['’-]+$/g, '')
  if (first.length < 2 || first.length > 30) return null
  if (!NAME_TOKEN_RE.test(first)) return null
  const letters = first.replace(/[^A-Za-z]/g, '')
  if (letters.length <= 1) return null
  if (first.includes('.') && letters.length <= 4) return null
  if (PARTICLE_RE.test(first)) return null
  if (ROLE_WORD_RE.test(first)) return null
  if (GREETING_RE.test(first)) return null
  return first
}

/**
 * Remove a person-name/addressee phrase that immediately follows a greeting.
 * "Hi Dawood, hope this helps" → "Hi, hope this helps"; "Hi Dawood" → "Hi".
 * Text that does not open with a greeting is returned unchanged.
 */
export function stripNameFromGreeting(text: string): string {
  const trimmed = (text ?? '').trim()
  if (!trimmed) return ''
  const match = trimmed.match(
    /^(\s*)(hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day)|hallo|hola|bonjour|salut)\b([\s,–—-]*)([^\s,–—-]+)?([\s,–—-]*)(.*)$/i,
  )
  if (!match) return trimmed

  const word = normalizeGreetingWord(match[2])
  const token = match[4]
  const separator = match[5] ?? ''
  const tail = (match[6] ?? '').replace(/^[\s,–—-]+/, '').trim()
  if (!token) return tail ? `${word}, ${tail}` : word

  const isNameLike = /^[\p{Lu}][\p{L}'’.-]+$/u.test(token) || ADDRESSEE_WORDS.has(token.toLowerCase())
  if (!isNameLike) return trimmed

  // A comma after the name ends it. Only a whitespace separator (or the hyphen
  // inside a compound name, "Jean-Luc") means the name may continue, so
  // "Hi Pieter, Great to connect" keeps its first body word instead of being
  // stripped to "Hi Pieter, to connect".
  const rest = /^\s*$/.test(separator) || separator === '-'
    ? tail.replace(/^(?:[\p{Lu}][\p{L}'’.-]+(?:\s+[\p{Lu}][\p{L}'’.-]+){0,3})[\s,–—-]*/u, '').trim()
    : tail
  return rest ? `${word}, ${rest}` : word
}

export interface GreetingSplit {
  word: string | null
  rest: string
}

/** Split a leading greeting word from the rest of the text. */
export function splitGreeting(text: string): GreetingSplit {
  const trimmed = (text ?? '').trim()
  const match = trimmed.match(GREETING_RE)
  if (!match) return { word: null, rest: trimmed }
  return {
    word: normalizeGreetingWord(match[1]),
    rest: trimmed.slice(match[0].length).replace(/^[\s,–—-]+/, '').trim(),
  }
}

export type RecipientGreetingReason =
  | 'ok'
  | 'no_salutation'
  | 'recipient_name_unknown'
  | 'non_name_addressee'
  | 'wrong_recipient_name'

export interface RecipientGreetingValidation {
  ok: boolean
  reason: RecipientGreetingReason
  /** The canonical salutation for this recipient, or null when it must be omitted. */
  salutation: string | null
}

function normalName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ')
    .trim()
}

function nameMatchesRecipient(
  phrase: string,
  firstName: string,
  fullName: string | null | undefined,
): boolean {
  const cleaned = phrase
    .trim()
    .replace(/^(?:mr|mrs|ms|miss|mx|dr|prof|professor|sir|madam|sheikh|haji)\.?\s+/i, '')
  const target = normalName(cleaned)
  if (!target) return false
  const candidates = [firstName, fullName]
    .filter((value): value is string => Boolean(value))
    .map(normalName)
  if (candidates.includes(target)) return true
  const firstToken = target.split(/\s+/)[0]
  return candidates.some((candidate) => candidate.split(/\s+/)[0] === firstToken)
}

/**
 * Does this text open with the recipient's name? When the recipient's name is
 * unknown the salutation is omitted (ok, salutation null) rather than guessed.
 * A name that belongs to someone else is a failure the quality gate can act on.
 */
export function validateRecipientGreeting(
  text: string,
  recipient: Partial<RecipientIdentity> | null | undefined,
): RecipientGreetingValidation {
  const trimmed = (text ?? '').trim()
  const firstName = recipient?.preferredFirst?.trim() || recipientFirstName(recipient?.fullName)
  const { word, rest } = splitGreeting(trimmed)

  if (!word) return { ok: true, reason: 'no_salutation', salutation: null }
  if (!firstName) return { ok: true, reason: 'recipient_name_unknown', salutation: null }

  const salutation = `${word} ${firstName}`
  const namePhrase = rest.split(/\s*[,\n.!?;–—]\s*/)[0]?.trim() ?? ''
  if (!namePhrase) return { ok: true, reason: 'ok', salutation }
  if (ADDRESSEE_WORDS.has(namePhrase.toLowerCase())) {
    return { ok: true, reason: 'non_name_addressee', salutation: null }
  }
  if (nameMatchesRecipient(namePhrase, firstName, recipient?.fullName)) {
    return { ok: true, reason: 'ok', salutation }
  }
  return { ok: false, reason: 'wrong_recipient_name', salutation }
}

/**
 * Sentence-case a body that follows a salutation, without lowercasing the
 * pronoun "I": "Hi Pieter, I can help" must not become "Hi Pieter, i can help".
 */
export function sentenceCaseAfterSalutation(text: string): string {
  if (/^I(['’]|\s|$)/.test(text)) return text
  return text.charAt(0).toLowerCase() + text.slice(1)
}

export type RecipientGreetingAction = 'ok' | 'corrected'

export interface RecipientGreetingCorrection {
  text: string
  action: RecipientGreetingAction
  reason: RecipientGreetingReason
  salutation: string | null
}

/**
 * Rebuild the salutation from the canonical recipient first name. Only the
 * greeting phrase is touched — a name elsewhere in the body is never rewritten.
 */
function applyRecipientSalutation(text: string, firstName: string): string {
  const { word, rest } = splitGreeting(stripNameFromGreeting(text))
  const salutation = `${word ?? 'Hi'} ${firstName}`
  const body = rest.trim()
  return body ? `${salutation}, ${body}` : salutation
}

/**
 * The one authority every outbound surface runs before a draft is usable.
 * A greeting that names the wrong person is corrected once, from the recipient
 * identity only; when that identity is unknown the salutation is omitted rather
 * than guessed. A sender/recipient shared first name stays valid.
 */
export function correctRecipientGreeting(
  text: string,
  recipient: Partial<RecipientIdentity> | null | undefined,
): RecipientGreetingCorrection {
  const trimmed = (text ?? '').trim()
  if (!trimmed) return { text, action: 'ok', reason: 'no_salutation', salutation: null }
  const firstName = recipient?.preferredFirst?.trim() || recipientFirstName(recipient?.fullName)
  const validation = validateRecipientGreeting(trimmed, recipient)

  if (validation.ok) {
    // Addressee words, missing salutations and unknown recipients pass through
    // unchanged; a real recipient name is reduced to the first name.
    if (validation.reason !== 'ok' || !firstName) {
      return { text: trimmed, action: 'ok', reason: validation.reason, salutation: validation.salutation }
    }
    const corrected = applyRecipientSalutation(trimmed, firstName)
    return {
      text: corrected,
      action: corrected === trimmed ? 'ok' : 'corrected',
      reason: 'ok',
      salutation: validation.salutation,
    }
  }

  // wrong_recipient_name: the recipient first name is known by construction
  // (validateRecipientGreeting only fails when it resolved one), so the wrong
  // name is always replaceable with the intended identity.
  const body = splitGreeting(stripNameFromGreeting(trimmed)).rest.trim()
  const word = splitGreeting(stripNameFromGreeting(trimmed)).word ?? 'Hi'
  const salutation = `${word} ${firstName}`
  return {
    text: body ? `${salutation}, ${body}` : salutation,
    action: 'corrected',
    reason: 'wrong_recipient_name',
    salutation,
  }
}
