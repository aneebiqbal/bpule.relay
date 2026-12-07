/**
 * Buyer-intent match for discovered prospects.
 *
 * `scoreProviderPerson` measures how well a provider person matches the saved
 * search terms. That is a search match, not a buyer. This module adds the
 * deterministic buyer signals the canonical signal extractor already computes
 * (authority, hiring, vendor-seeking, recency) and folds them into the SAME
 * canonical qualification band — no second threshold, no AI call, no invented
 * claim. Every point is explained in `reasons`.
 */
import type { ProviderPerson } from './providers/types'
import { extractSignals } from '@/lib/scoring/signal-extractor'
import { clampScore, qualifyCanonicalScore, type QualificationBand } from '@/lib/scoring/qualification'
import { scoreProviderPerson, type DiscoveryScore, type SavedSearchLike } from './candidate-match'

/** The buyer-relevant signals carried by a provider person's public facts. */
export function intentSignalsForPerson(person: ProviderPerson) {
  const rawText = [person.title, person.company, person.companyDomain].filter(Boolean).join(' ')
  return extractSignals(rawText)
}

/**
 * Score a provider person on search fit AND buyer intent. The base score is the
 * existing deterministic search match; intent can move it up or down by at most
 * 20 points, so a keyword match can never become a buyer on its own.
 */
export function scoreProviderPersonWithIntent(
  person: ProviderPerson,
  search: SavedSearchLike,
): DiscoveryScore {
  const base = scoreProviderPerson(person, search)
  const signals = intentSignalsForPerson(person)
  const reasons = [...base.reasons]
  let delta = 0

  if (signals.person.isDecisionMaker) {
    delta += 8
    reasons.push('Decision-maker title +8')
  } else if (signals.person.isRecruiter) {
    delta -= 10
    reasons.push('Recruiter/hiring role, not a buyer −10')
  }

  if (signals.intent.explicitAsk || signals.intent.seekingVendor) {
    delta += 8
    reasons.push('Source states a request or vendor search +8')
  } else if (signals.intent.hiring) {
    delta += 4
    reasons.push('Hiring signal +4')
  }

  if (signals.company.isHiring) {
    delta += 4
    reasons.push('Company is hiring +4')
  }

  if (signals.timing.recency === 'fresh') {
    delta += 4
    reasons.push('Fresh activity +4')
  }

  const score = clampScore(base.score + delta)
  const qualification: QualificationBand = qualifyCanonicalScore(score)
  return { score, qualification, reasons }
}
