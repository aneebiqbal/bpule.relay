/**
 * The permanent Upwork acquisition playbook.
 *
 * Concise and operational: every instruction improves a product decision. It is
 * grounded in the platform behaviour documented in the source registry and is
 * deliberately separated from commercial hypothesis.
 */

export interface PlaybookSection {
  key: string
  title: string
  /** What the rep does. */
  actions: string[]
  /** What Relay enforces automatically. */
  enforced: string[]
  /** Documented platform behaviour only. */
  sources: string[]
}

export const PLAYBOOK_VERSION = 'upwork_playbook_v1'

export const UPWORK_PLAYBOOK: PlaybookSection[] = [
  {
    key: 'qualification',
    title: 'Job qualification',
    actions: [
      'Score the job before you spend a Connect; the canonical score never depends on which profile applies.',
      'Treat unverified payment and suspicious off-platform asks as hard stops, not warnings.',
      'A stale job is historical, not lost — requalify deliberately if a client reply or invitation makes it live.',
    ],
    enforced: ['Canonical upwork_score_v1 is computed once and stored.', 'Suspicious signals cap the job score.'],
    sources: ['Upwork Help: Find work and job posts', 'Upwork Terms of Service'],
  },
  {
    key: 'matching',
    title: 'Role-specific matching',
    actions: [
      'Every captured job is evaluated against every eligible profile — never only the selected one.',
      'Judge role suitability separately from stack overlap: a DevOps engineer is not automatically a fractional CTO.',
      'If nobody is genuinely suitable, recommend no application.',
    ],
    enforced: ['Two-stage matching keeps attractiveness, suitability and confidence independent.', 'Keyword-only matches are flagged and downgraded.'],
    sources: ['Relay Upwork playbook (internal)'],
  },
  {
    key: 'positioning',
    title: 'Profile positioning',
    actions: [
      'Position from verified experience and observed demand, never from keyword volume claims.',
      'Keep one canonical dossier per real person; company capabilities stay labelled as company capabilities.',
      'Do not change positioning on a handful of applications.',
    ],
    enforced: ['Title suggestions require evidence for the capability they add.', 'Variants are versioned and tied to submissions.'],
    sources: ['Upwork Help: Your profile and title', 'Upwork Community: profile optimization'],
  },
  {
    key: 'proposals',
    title: 'Proposal writing',
    actions: [
      'Answer the client’s actual problem in the first two sentences.',
      'Cite one or two attributable examples, then a short approach.',
      'Never fabricate employers, achievements, certifications or metrics.',
    ],
    enforced: ['Deterministic quality gate blocks banned openers, invented numbers and missing proof.', 'Screening answers are checked separately from the letter.'],
    sources: ['Upwork Help: Proposals and Connects', 'Upwork Help: Screening questions'],
  },
  {
    key: 'communication',
    title: 'Client communication',
    actions: [
      'A client reply outranks new job discovery.',
      'Generate the next reply from the actual conversation; never repeat the proposal.',
      'Keep pre-contract communication on Upwork; never auto-send.',
    ],
    enforced: ['Reply generation is draft-only and requires a human copy.', 'Conversation context survives reload.'],
    sources: ['Upwork Terms of Service: Off-platform and circumvention'],
  },
  {
    key: 'interviews',
    title: 'Interviews and closing',
    actions: [
      'Prepare evidence for the client’s own screening questions first.',
      'Record the agreed scope, rate and milestones before handoff.',
      'A contract is won only after the client confirms it.',
    ],
    enforced: ['Interview briefs are grounded in approved proof; gaps are named.', 'Revenue is split into agreed, invoiced and collected.'],
    sources: ['Upwork Help: Interviews and offers', 'Upwork Help: Contracts'],
  },
  {
    key: 'learning',
    title: 'Commercial learning',
    actions: [
      'Learn from submitted proposals, human edits, replies and outcomes — not from generated drafts.',
      'A missing outcome is not a rejection; record "no reply observed".',
      'Propose bounded, reviewable improvements; never rewrite a profile from one failure.',
    ],
    enforced: ['Connects are counted only from confirmed submissions.', 'Performance views separate preparation volume from commercial activity.'],
    sources: ['Relay Upwork playbook (internal)'],
  },
  {
    key: 'compliance',
    title: 'Platform compliance',
    actions: [
      'Do not scrape restricted pages, bypass authentication or automate prohibited access.',
      'Never ask for Upwork passwords or session cookies.',
      'Never move contact or payment off-platform before a contract.',
    ],
    enforced: ['Capture accepts only user-pasted text, URLs and uploaded documents.', 'Proposals containing off-platform asks are blocked.'],
    sources: ['Upwork Terms of Use', 'Upwork API terms'],
  },
]

export function playbookSection(key: string): PlaybookSection | null {
  return UPWORK_PLAYBOOK.find((section) => section.key === key) ?? null
}
