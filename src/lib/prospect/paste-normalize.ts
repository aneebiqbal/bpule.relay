/**
 * Strip LinkedIn interface chrome from a pasted profile before any analysis.
 *
 * Copying a LinkedIn page picks up button and link labels ("View Jane Doe's
 * profile", "Message", "Follow"). They are not evidence about the prospect,
 * and leaving them in changed the extracted name and, through it, lead
 * eligibility. Section headers (About, Experience, Activity, Posts) and
 * connection-degree badges are kept: the segmenter and the input classifier
 * rely on them.
 */

const VIEW_PROFILE = /^view\s+(?:(.+?)(?:['’]s?)\s+)?(?:full\s+)?profile\.?$/i

const CHROME_LINE =
  /^(?:message|follow|following|connect|pending|more|more actions|save to pdf|send profile in a message|report\s*\/\s*block|contact info|view (?:full )?profile|open to|add profile section|enhance profile|resources|show all|see more|see less|…\s*see more|\.\.\.\s*see more|vernetzen|nachricht|folgen|kontakt|folgen sie uns|profil ansehen|people\s+also\s+viewed|similar\s+(?:profiles|people)|people\s+you\s+may\s+know|profile\s+language|who\s+viewed\s+(?:your|this)\s+profile|settings\s*(?:&|and)\s*privacy|help\s+center|accessibility|send\s+feedback|recommendations?\s+received|followers?|following|verified|premium)$/i

// LinkedIn renders the connection degree and the action buttons on ONE line
// ("3rd · Connect", "2. · Vernetzen", "2nd • Message"). Neither half is
// evidence: the degree is not a title and the button is not a company. Strip
// the whole line so it can never become a role, company or subtitle
// (QA RQA-003).
const DEGREE_CHROME_LINE =
  /^\W*\d+(?:\.\d+)?\.?\s*(?:(?:st|nd|rd|th)\b)?[\s·•|]*(?:connect|message|follow|following|pending|vernetzen|nachricht|folgen|kontakt|open\s+to\s+work)?\s*$/i

export function isLinkedInChromeLine(line: string): boolean {
  const t = line.trim()
  if (!t) return false
  return VIEW_PROFILE.test(t) || CHROME_LINE.test(t) || DEGREE_CHROME_LINE.test(t)
}

/** "View Jane Doe's profile" → "Jane Doe". Null when the line is not that label. */
export function nameFromViewProfileLabel(line: string): string | null {
  const m = line.trim().match(VIEW_PROFILE)
  const name = m?.[1]?.trim()
  return name ? name : null
}

/**
 * Strip Markdown formatting from a pasted profile. LinkedIn and other sources
 * render a name as `### **Oliver Haines**`; the markers are formatting, not
 * identity, and must not reach the extractor.
 */
export function stripMarkdownFormatting(rawText: string): string {
  return rawText
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) =>
      line
        .replace(/^\s{0,3}#{1,6}\s+/, '') // ATX heading
        .replace(/^\s*>\s?/, '') // blockquote
        .replace(/^\s*[-*+•]\s+/, '') // bullet
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // [text](url)
        .replace(/\*\*([^*]+)\*\*/g, '$1') // bold
        .replace(/__([^_]+)__/g, '$1') // bold
        .replace(/\*([^*\n]+)\*/g, '$1') // italic
        .replace(/`([^`]+)`/g, '$1') // inline code
        .replace(/\s+$/, ''),
    )
    .join('\n')
}

export function normalizeProspectPaste(rawText: string): string {
  const seenLines = new Set<string>()
  const out: string[] = []
  for (const line of stripMarkdownFormatting(rawText).split('\n')) {
    if (isLinkedInChromeLine(line)) continue
    const clean = line.replace(/\s+$/, '')
    const key = clean.trim().toLowerCase()
    if (!key) {
      out.push('')
      continue
    }
    // Repeated headings and duplicate posts: a paste that crosses a tab or
    // post boundary repeats whole lines. A repeat is chrome, not content.
    if (seenLines.has(key)) continue
    seenLines.add(key)
    out.push(clean)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * Display name for a lead saved before chrome stripping existed:
 * "View Riya Rajeev’s profile, open to work" → "Riya Rajeev".
 */
export function displayContactName(name: string | null | undefined): string | null {
  const t = name?.trim()
  if (!t) return null
  const m = t.match(/^view\s+(.+?)['’]s?\s+(?:full\s+)?profile\b.*$/i)
  return m?.[1]?.trim() || t
}
