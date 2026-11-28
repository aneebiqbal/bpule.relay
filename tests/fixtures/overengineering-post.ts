/**
 * Permanent regression fixture — the over-engineering post.
 *
 * It carries three defects the editorial pipeline must catch:
 * 1. an incomplete codebase-size claim ("until the codebase was" / "under10")
 * 2. an unverified 30% deployment improvement with no anchor
 * 3. an unverified two-month onboarding improvement with no anchor
 *
 * The approved evidence below deliberately does NOT contain any of those
 * numbers, so a revision cannot invent support for them.
 */
import type { ApprovedFacts, EditorialEvidence } from '@/lib/content/editorial/evidence'

export const OVERENGINEERING_POST = `We kept adding layers until the codebase was

under10 modules and nobody could trace a request end to end.

We built an event bus, a rules engine and a plugin system for a tool with one consumer.

Deployment time dropped 30%.

Onboarding went from two months to three days.

The lesson: simplicity is a feature, but we learned it the expensive way.`

export const OVERENGINEERING_EVIDENCE: EditorialEvidence = {
  persona: 'Staff engineer running a small deploy pipeline.',
  facts: [
    { text: 'Rebuilt the deploy pipeline last quarter.', provenance: 'self_reported' },
    { text: 'The old script took 40 minutes per deploy and failed silently.', provenance: 'measured' },
  ],
  sources: ['internal deploy metrics'],
}

export const OVERENGINEERING_APPROVED_FACTS: ApprovedFacts = [
  { text: 'Rebuilt the deploy pipeline last quarter.', provenance: 'self_reported' },
  { text: 'The old script took 40 minutes per deploy and failed silently.', provenance: 'measured' },
]
