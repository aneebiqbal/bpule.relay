/**
 * Draft generation state — one explicit lifecycle for outreach generation.
 *
 * The old shape was ambiguous: an empty `draftText` plus a `draftFailed` flag
 * could not distinguish "never asked" from "asked and refused by policy" from
 * "asked and failed". A SKIP lead whose Generate click silently produced
 * nothing read as a bug in the generator rather than a policy decision.
 *
 * The state is the single source of truth for what the UI shows, so a policy
 * skip is never a silent empty result.
 */

import { SCORING_VERSION } from '@/lib/intelligence-v3/versions'

export type DraftGenerationState =
  | 'NOT_REQUESTED'
  | 'GENERATING'
  | 'GENERATED'
  | 'SKIPPED_BY_POLICY'
  /** @deprecated Legacy single-boolean state; the draft path uses generationBlock now. */
  | 'NEEDS_RESCORING'
  | 'FAILED'

/** Shown when policy refuses outreach. Exact wording is part of the contract. */
export const SKIP_POLICY_MESSAGE =
  'Outreach is disabled because Relay does not recommend contacting this lead.'

export interface DraftGenerationInput {
  /** The lead's canonical verdict. A `skip` verdict refuses outreach. */
  verdict: string | null | undefined
  generating: boolean
  draftText: string
  /**
   * @deprecated The single boolean collapsed five prerequisites into one
   * misleading message. The draft path no longer sets it — use
   * `resolveGenerationOutcome` (below) for the structured block. Retained as
   * a compatibility shim for existing callers/tests.
   */
  needsRescoring: boolean
  /** Generation was attempted and did not produce a draft. */
  failed: boolean
}

/**
 * Resolve the draft state. Policy is checked before the outcome so a SKIP lead
 * is never reported as a generator failure.
 */
export function resolveDraftGenerationState(input: DraftGenerationInput): DraftGenerationState {
  if (input.verdict === 'skip') return 'SKIPPED_BY_POLICY'
  if (input.generating) return 'GENERATING'
  if (input.draftText.trim()) return 'GENERATED'
  if (input.needsRescoring) return 'NEEDS_RESCORING'
  if (input.failed) return 'FAILED'
  return 'NOT_REQUESTED'
}

/** Whether the Generate control is offered at all. */
export function canGenerateDraft(state: DraftGenerationState): boolean {
  return state !== 'SKIPPED_BY_POLICY'
}

/** Whether the state must be surfaced to the rep rather than left silent. */
export function draftStateMessage(state: DraftGenerationState): string | null {
  switch (state) {
    case 'SKIPPED_BY_POLICY':
      return SKIP_POLICY_MESSAGE
    case 'NEEDS_RESCORING':
      return 'This lead needs rescoring before a message can be written.'
    case 'FAILED':
      return 'Generation failed. Retry.'
    default:
      return null
  }
}

// ── Structured generation blocks (V10.2) ─────────────────────────────────────
//
// ONE authority for "what blocks message preparation". The old single
// `needsRescoring` boolean collapsed five different prerequisites into one
// misleading message ("this lead needs rescoring") — a missing sender profile,
// a thin scrape and a stale score all looked identical. The draft path now
// classifies the block and the composer renders the matching action.

/** The five distinct prerequisites that can block message preparation. */
export type GenerationPrerequisite = 'score' | 'research' | 'identity' | 'permission' | 'sending'

/**
 * Gate kinds the composer already renders (components/leads/draft-gating.ts).
 * `prerequisite` carries the five-way classification; `kind` is the wire value.
 */
export type GenerationBlockKind =
  | 'stale_score'
  | 'research_missing'
  | 'identity_unresolved'
  | 'permission_sending'
  | 'sending_blocked'
  /** Policy: no credible reason to contact. Terminal, not actionable. */
  | 'no_action'

export interface GenerationBlock {
  kind: GenerationBlockKind
  /** Which of the five prerequisites this block represents. */
  prerequisite: GenerationPrerequisite
  /** True when the rep can resolve it from the composer (rescore / assign profile / research). */
  actionable: boolean
  /** True when the one-click rescore action applies. */
  rescore?: boolean
  reason: string
}

export type GenerationPermission = 'permitted' | 'requires_review' | 'opted_out' | 'blocked' | 'unknown'
export type GenerationThreadStatus = 'NO_THREAD' | 'UNVERIFIED' | 'VERIFIED' | 'DISMISSED'

export interface GenerationPrerequisites {
  type: 'dm' | 'connection' | 'upwork' | 'followup' | 'reply'
  /** Canonical 0-100 commercial score, when one exists. Never invented. */
  canonicalScore: number | null
  /** Scoring version the stored score was produced under. */
  scoreVersion: string | null
  /** Research completeness 0-100, when the pipeline reported it. */
  researchCompleteness: number | null
  /** Some stored material (signal evidence, source text, tags) to write from. */
  hasMaterial: boolean
  /** A sender profile is selected. */
  hasProfile: boolean
  /** A reply has the prospect's actual words to answer. */
  hasReplyContext: boolean
  /** Identity verification of the inbound thread. */
  threadStatus: GenerationThreadStatus
  /** Communication permission (opt-out / suppression / closed status). */
  permission: GenerationPermission
  permissionReason: string | null
  /** An actual sending restriction (as opposed to a preparation gap). */
  sendingRestricted: boolean
  sendingReason: string | null
  messageJob: string | null
}

/** Shown when a stale score does not stop a reply from being prepared. */
export const SCORE_STALE_NOTICE = 'Score stale — verify before sending.'

export interface GenerationOutcome {
  /** Every unmet prerequisite, in precedence order (for the readiness UI). */
  blocks: GenerationBlock[]
  /** The one hard block that stops drafting, if any. */
  block: GenerationBlock | null
  /** A soft block drafting proceeds past, surfaced as a visible notice. */
  notice: GenerationBlock | null
}

/**
 * Derive every unmet prerequisite, hardest first. Pure and deterministic —
 * the draft path, the rescore route and the composer's readiness panel all
 * read this one classification.
 */
export function deriveGenerationBlocks(p: GenerationPrerequisites): GenerationBlock[] {
  const blocks: GenerationBlock[] = []

  if (p.permission === 'opted_out' || p.permission === 'blocked') {
    blocks.push({
      kind: 'permission_sending',
      prerequisite: 'permission',
      actionable: false,
      reason: p.permissionReason ?? 'Outreach is blocked for this lead.',
    })
  }

  // The real route only derives a strategy once a sender profile is selected,
  // so "no profile and no strategy" is the same failure as the old
  // "no sender profile selected" reason. A caller that supplies a strategy
  // directly (preview/eval) is not blocked on the missing profile.
  if (!p.hasProfile && p.messageJob == null) {
    blocks.push({
      kind: 'identity_unresolved',
      prerequisite: 'identity',
      actionable: true,
      reason: 'No sender profile selected. Assign a profile to write outreach.',
    })
  } else if (p.type === 'reply' && (p.threadStatus === 'UNVERIFIED' || p.threadStatus === 'DISMISSED')) {
    blocks.push({
      kind: 'identity_unresolved',
      prerequisite: 'identity',
      actionable: true,
      reason: 'The latest inbound message has no verified sender. Confirm the identity before drafting from it.',
    })
  } else if (p.type === 'reply' && !p.hasReplyContext) {
    blocks.push({
      kind: 'identity_unresolved',
      prerequisite: 'identity',
      actionable: false,
      reason: 'No inbound message to reply to.',
    })
  }

  if (p.sendingRestricted) {
    blocks.push({
      kind: 'sending_blocked',
      prerequisite: 'sending',
      actionable: false,
      reason: p.sendingReason ?? 'Sending is restricted for this lead.',
    })
  }

  if (!p.hasMaterial) {
    blocks.push({
      kind: 'research_missing',
      prerequisite: 'research',
      actionable: true,
      reason: 'No stored signal evidence, tags or source text to build a message from.',
    })
  } else if (p.researchCompleteness != null && p.researchCompleteness < 35) {
    blocks.push({
      kind: 'research_missing',
      prerequisite: 'research',
      actionable: true,
      reason: `Research is only ${Math.round(p.researchCompleteness)}% complete. Refresh the signals before writing.`,
    })
  }

  const score = scoreBlock(p)
  if (score) blocks.push(score)

  return blocks
}

/**
 * Resolve the outcome for one draft request: the hard block that stops it, or
 * the soft notice it proceeds past. A stale/missing commercial score never
 * hard-blocks a reply that has a verified inbound turn to answer — the
 * first-party conversation is enough evidence to prepare a reply, and the
 * rep gets a visible "verify before sending" notice plus a rescore action.
 */
export function resolveGenerationOutcome(p: GenerationPrerequisites): GenerationOutcome {
  const blocks = deriveGenerationBlocks(p)
  const hard = blocks.find((b) => isHardBlock(b, p)) ?? null
  const soft = blocks.find((b) => !isHardBlock(b, p)) ?? null
  return {
    blocks,
    block: hard,
    notice: soft
      ? { ...soft, reason: soft.prerequisite === 'score' ? SCORE_STALE_NOTICE : soft.reason }
      : null,
  }
}

function isHardBlock(block: GenerationBlock, p: GenerationPrerequisites): boolean {
  if (block.prerequisite === 'permission' || block.prerequisite === 'identity' || block.prerequisite === 'sending') {
    return true
  }
  // score/research: a reply with a verified inbound turn has first-party
  // evidence, so a stale score or thin scrape must not stop it being answered.
  return !(p.type === 'reply' && p.hasReplyContext && p.threadStatus === 'VERIFIED')
}

function scoreBlock(p: GenerationPrerequisites): GenerationBlock | null {
  if (p.scoreVersion != null && p.scoreVersion !== SCORING_VERSION) {
    return {
      kind: 'stale_score',
      prerequisite: 'score',
      actionable: true,
      rescore: true,
      reason: `Stored score ${p.scoreVersion} was computed by an older intelligence version (current ${SCORING_VERSION}).`,
    }
  }
  if (p.canonicalScore == null && p.scoreVersion == null) {
    return {
      kind: 'stale_score',
      prerequisite: 'score',
      actionable: true,
      rescore: true,
      reason: 'This lead has no canonical score yet.',
    }
  }
  return null
}
