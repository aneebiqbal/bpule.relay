/**
 * Editorial intelligence pipeline — pure, dependency-light, browser-safe.
 *
 * The Studio editor calls these functions directly; the daily brief engine
 * does not import them (it owns generation, this owns critique and revision).
 */
export { critiquePost, type CritiqueIssue, type PostCritique } from './critique'
export type { CritiqueLabel } from '../intelligence/v2/post-quality'
export {
  checkPersonaAlignment,
  PROFESSION_KEYS,
  type PersonaAlignment,
  type PersonaProfile,
  type ProfessionKey,
} from './persona'
export {
  checkVisualPrompt,
  isVisualPromptUsable,
  VISUAL_PROMPT_LABELS,
  type VisualPromptIssue,
  type VisualPromptLabel,
} from './visual'
export {
  checkEvidence,
  detectInventedClaims,
  normalizeMetricValue,
  type ApprovedFact,
  type ApprovedFacts,
  type ClaimCheck,
  type ClaimVerdict,
  type EditorialEvidence,
  type EvidenceReport,
  type InventedClaim,
  type InventedClaimKind,
} from './evidence'
export {
  revisePost,
  type ReviseOptions,
  type ReviseResult,
  type ReviseSelection,
  type ReviseTone,
} from './revise'
