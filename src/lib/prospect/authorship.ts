/**
 * BUG-63 — canonical post authorship.
 *
 * A pasted LinkedIn activity feed interleaves the prospect's OWN posts with
 * reposts, shared articles, quoted third-party content and the prospect's own
 * comments on those shares. Every one of those blocks used to be read as the
 * prospect's own words, so another person's opinion, employer, achievement or
 * hiring need became the prospect's commercial-intent evidence.
 *
 * This module is the single authorship boundary for the research-to-message
 * pipeline. It classifies a post block, and the filter keeps only blocks the
 * prospect actually authored (their original posts and their own comments on
 * shared content). Reposts, shared articles, quoted third-party content and
 * blocks whose authorship cannot be established are omitted from
 * personalization and from commercial-intent evidence.
 */

export type PostAuthorship =
  | 'ORIGINAL'
  | 'REPOST'
  | 'SHARED_ARTICLE'
  | 'QUOTED_THIRD_PARTY'
  | 'PROSPECT_COMMENT'
  | 'UNKNOWN'

/** Authorship may be established from these markers only — never guessed. */
const VIEW_PROFILE_RE = /^View\s+(.+?)['’]s?\s+profile$/i
const VIEW_COMPANY_RE = /^View company:\s*(.+)$/i
const REPOST_RE = /\b(repost(?:ed|ing)?|reposted\s+this|shared\s+(?:this|the)\s+(?:post|article|story)|liked\s+this|commented\s+on\s+this)\b/i
const SHARED_ARTICLE_RE = /\b(?:read\s+(?:the\s+)?(?:full\s+)?(?:article|story)|full\s+article|via\s+@|published\s+(?:in|on)|article\s+link|newsletter)\b/i
const QUOTED_PASSAGE_RE = /^["“].+["”]$/
const FIRST_PERSON_RE = /\b(?:i|i'm|i've|i'd|we|we're|we've|we'd|my|our|me|us)\b/i

export interface AuthoredBlock {
  authorship: PostAuthorship
  text: string
  authorName: string | null
}

function normalizeName(value: string | null | undefined): string | null {
  const trimmed = (value ?? '').trim().toLowerCase()
  return trimmed || null
}

/**
 * True when the block carries the prospect's own comment header — LinkedIn
 * renders the commenter's name on its own line above their words. Only that
 * makes a share's comment attributable to the prospect; a shared body full of
 * somebody else's "we" must never count.
 */
function hasProspectCommentHeader(block: string, prospectName: string | null): boolean {
  if (!prospectName?.trim()) return false
  const name = prospectName.trim().toLowerCase()
  return block
    .split(/\r?\n/)
    .some((line) => line.trim().toLowerCase() === name)
}

/**
 * Classify one activity block. `prospectName` is the profile owner's name; a
 * block is the prospect's own only when the attribution marker names them or
 * the block is first-person authored without any third-party share marker.
 */
export function classifyPostBlock(block: string, prospectName: string | null = null): PostAuthorship {
  const text = block.trim()
  if (!text) return 'UNKNOWN'

  const lines = text.split(/\r?\n/)
  const firstLine = (lines[0] ?? '').trim()

  const viewCompany = VIEW_COMPANY_RE.exec(firstLine)
  if (viewCompany) {
    // A company page share is somebody else's content; only the prospect's own
    // comment header makes any of it theirs.
    return hasProspectCommentHeader(text, prospectName) ? 'PROSPECT_COMMENT' : 'REPOST'
  }

  const viewProfile = VIEW_PROFILE_RE.exec(firstLine)
  if (viewProfile) {
    const author = normalizeName(viewProfile[1])
    const owner = normalizeName(prospectName)
    if (owner && author === owner) return 'ORIGINAL'
    return hasProspectCommentHeader(text, prospectName) ? 'PROSPECT_COMMENT' : 'REPOST'
  }

  // "X reposted this" / "X shared this" without a View marker: the named
  // sharer is the prospect, the underlying post is not.
  if (REPOST_RE.test(firstLine) || REPOST_RE.test(text.slice(0, 120))) {
    return hasProspectCommentHeader(text, prospectName) ? 'PROSPECT_COMMENT' : 'REPOST'
  }

  // A bare quoted passage is someone else's words unless the block also
  // carries the prospect's own first-person framing.
  const quotedOnly = lines.filter((line) => line.trim()).every((line) => QUOTED_PASSAGE_RE.test(line.trim()))
  if (quotedOnly) {
    return FIRST_PERSON_RE.test(text) ? 'ORIGINAL' : 'QUOTED_THIRD_PARTY'
  }

  if (SHARED_ARTICLE_RE.test(text) && !FIRST_PERSON_RE.test(text)) return 'SHARED_ARTICLE'
  if (FIRST_PERSON_RE.test(text)) return 'ORIGINAL'

  return 'UNKNOWN'
}

/**
 * Split an activity section into blocks. A "View <author>'s profile" marker
 * starts a new block (it names the author of everything after it), and a blank
 * line separates posts.
 */
export function splitPostBlocks(lines: string[]): string[] {
  const blocks: string[] = []
  let current: string[] = []

  const flush = () => {
    const text = current.join('\n').trim()
    if (text) blocks.push(text)
    current = []
  }

  for (const raw of lines) {
    const line = raw.trim()
    const isMarker = VIEW_PROFILE_RE.test(line) || VIEW_COMPANY_RE.test(line)
    if (isMarker) {
      flush()
      current.push(line)
      continue
    }
    if (!line) {
      flush()
      continue
    }
    current.push(line)
  }
  flush()
  return blocks
}

/**
 * True when a line starts a new activity block: an author marker ("View
 * Anna's profile") or a share marker ("Anna reposted this"). Used to give a
 * quoted line the block context it needs for authorship (BUG-63).
 */
export function isPostBlockStart(line: string): boolean {
  const text = line.trim()
  return VIEW_PROFILE_RE.test(text) || VIEW_COMPANY_RE.test(text) || REPOST_RE.test(text)
}

/**
 * The activity block that contains line `index`. An author/share marker starts
 * a new block and a blank line separates blocks, so a quoted line preceded by
 * a repost marker is classified with that marker instead of on its own
 * (BUG-63).
 */
export function postBlockAt(lines: string[], index: number): string {
  let start = 0
  for (let i = 0; i <= index && i < lines.length; i += 1) {
    const line = lines[i].trim()
    if (isPostBlockStart(line)) start = i
    else if (line === '') start = i + 1
  }
  return lines.slice(start, index + 1).join('\n')
}

/**
 * The blocks the prospect actually authored. Unknown authorship is omitted:
 * a post we cannot prove is the prospect's must never be personalized or
 * scored as their commercial intent.
 */
export function isProspectAuthored(authorship: PostAuthorship): boolean {
  return authorship === 'ORIGINAL' || authorship === 'PROSPECT_COMMENT'
}

/**
 * Content authored by somebody else. These are excluded from both
 * personalization and commercial-intent evidence.
 */
export function isThirdPartyContent(authorship: PostAuthorship): boolean {
  return authorship === 'REPOST' || authorship === 'SHARED_ARTICLE' || authorship === 'QUOTED_THIRD_PARTY'
}

/**
 * Filter a raw activity/posts section down to prospect-authored blocks.
 * Text outside the activity region (identity, About, Experience) is owned by
 * the prospect by default and is never passed through here.
 */
export function filterProspectAuthoredPosts(sectionText: string, prospectName: string | null): string {
  const kept = splitPostBlocks(sectionText.split(/\r?\n/))
    .filter((block) => isProspectAuthored(classifyPostBlock(block, prospectName)))
  return kept.join('\n\n')
}

/**
 * Apply authorship scoping to a full paste: only the Activity/Posts region is
 * filtered; the profile header and structured sections stay intact.
 */
export function filterProspectAuthoredText(rawText: string, prospectName: string | null): string {
  if (!prospectName || !prospectName.trim()) return rawText
  const lines = rawText.split(/\r?\n/)
  const out: string[] = []
  let inActivity = false
  let activityBuffer: string[] = []

  const flushActivity = () => {
    if (activityBuffer.length > 0) {
      out.push(filterProspectAuthoredPosts(activityBuffer.join('\n'), prospectName))
      activityBuffer = []
    }
  }

  for (const line of lines) {
    const trimmed = line.trim()
    const isActivityHeader = /^(activity|posts?|comments|images|highlights)\b/i.test(trimmed)
    if (isActivityHeader) {
      flushActivity()
      inActivity = true
      out.push(line)
      continue
    }
    // A structured profile section ends the activity region.
    if (inActivity && /^(about|experience|education|licenses?\s*&\s*certifications?|skills|volunteering|interests|projects|publications|honors?\s*&\s*awards?|recommendations)\b/i.test(trimmed)) {
      flushActivity()
      inActivity = false
      out.push(line)
      continue
    }
    if (inActivity) activityBuffer.push(line)
    else out.push(line)
  }
  flushActivity()

  return out.join('\n')
}
