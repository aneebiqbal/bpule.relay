/**
 * Communication-preference learning — advisory writing guidance only.
 *
 * The single store for "how this organization wants outreach written". A
 * preference never grants permission, lifts suppression, weakens factual
 * grounding or changes identity policy: those gates run before and after this
 * module and are not influenced by it.
 *
 * Source of truth for a preference is approved feedback (`message_feedback`,
 * V13). Outcomes and prospect responses are NOT stored here — they keep their
 * existing authorities (leads/conversation_states, decision_history,
 * revenue-intelligence writers). Recording is idempotent on
 * `source_feedback_id`; reversal is revoke, never delete.
 */
import type { DbClient } from '@/lib/db/types'
import type { AuthContext } from '@/lib/auth/organization'

export const LEARNING_CATEGORIES = [
  'wrong_identity', 'wrong_company', 'generic', 'poor_relevance',
  'unsupported_claim', 'missed_opportunity', 'unnecessary_pitch',
  'incorrect_tone', 'excessive_length', 'incorrect_next_action',
] as const
export type LearningCategory = (typeof LEARNING_CATEGORIES)[number]

export function isLearningCategory(value: unknown): value is LearningCategory {
  return typeof value === 'string' && (LEARNING_CATEGORIES as readonly string[]).includes(value)
}

/** Hard ceiling for one stored preference. */
export const PREFERENCE_MAX_CHARS = 500
/** Bounded retrieval: default count, maximum count, rendered ceiling. */
export const LEARNED_PREFERENCE_LIMIT = 5
export const LEARNED_PREFERENCE_MAX = 20
export const LEARNED_PREFERENCE_CHARS = 800

/**
 * Candidate fetch ceiling. Retrieval is small by construction (one org's
 * approved preferences); ranking and the 800-char bound run in memory so the
 * query stays portable across the PostgREST and Neon adapters.
 * shortcut: a org with >500 ACTIVE preferences would need a scoped SQL query;
 * upgrade only if that ever happens.
 */
const CANDIDATE_FETCH_LIMIT = 500

export interface CommunicationPreference {
  id: string
  category: LearningCategory
  preference: string
}

/**
 * Canonical learning-signal interpretation. Every signal type maps to the
 * authority that already owns it; this module only owns the advisory writing
 * preference. No new outcome/response table is created.
 */
export const LEARNING_SIGNAL_AUTHORITIES = {
  human_writing_preference:
    'communication_preferences (advisory writing guidance; the only writer)',
  identity_correction:
    'message_feedback wrong_identity/wrong_company + the identity contract (resolveRecipientIdentity)',
  factual_correction:
    'message_feedback unsupported_claim + claim grounding / approved evidence; never a writing preference',
  strategy_correction:
    'message_feedback missed_opportunity/unnecessary_pitch/incorrect_next_action + outreach strategy',
  manager_approved_improvement:
    'message_feedback APPROVED (approved_text/coaching_note) + assigned_tasks; source_feedback_id links the preference',
  prospect_response:
    'leads.status / conversation_states (existing revenue-intelligence outcome authorities)',
  commercial_outcome:
    'leads.status + decision_history via src/lib/brain/outcomes.ts (never inferred from a flag)',
  coaching_outcome:
    'assigned_tasks + training_progress via src/lib/training/coaching.ts',
} as const
export type LearningSignalKind = keyof typeof LEARNING_SIGNAL_AUTHORITIES

function clip(text: string, max: number): string {
  const trimmed = String(text ?? '').trim().replace(/\s+/g, ' ')
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed
}

function nullable(value: string | null | undefined): string | null {
  const trimmed = String(value ?? '').trim()
  return trimmed ? trimmed : null
}

function normalizeLimit(value: number | undefined): number {
  const parsed = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : LEARNED_PREFERENCE_LIMIT
  return Math.max(1, Math.min(LEARNED_PREFERENCE_MAX, parsed))
}

/** A row applies when its scope is null (org-wide) or equals the requested scope. */
function matchesScope(rowValue: string | null, requested: string | null): boolean {
  return requested === null ? rowValue === null : rowValue === null || rowValue === requested
}

/** Exact scope matches first; null-weighted org-wide rows rank last. */
function specificity(
  row: Record<string, unknown>,
  requested: { profileId: string | null; channel: string | null; objective: string | null },
): number {
  let score = 0
  if (requested.profileId !== null && (row.profile_id ?? null) === requested.profileId) score += 1
  if (requested.channel !== null && (row.channel ?? null) === requested.channel) score += 1
  if (requested.objective !== null && (row.objective ?? null) === requested.objective) score += 1
  return score
}

/** Null-safe natural-key lookup across every ACTIVE row for the org. */
async function findActiveMatch(
  client: DbClient,
  orgId: string,
  key: { profileId: string | null; channel: string | null; objective: string | null; category: string; preference: string },
): Promise<string | null> {
  const res = await client
    .from('communication_preferences')
    .select('id, profile_id, channel, objective, category, preference')
    .eq('organization_id', orgId)
    .eq('status', 'ACTIVE')
    .limit(CANDIDATE_FETCH_LIMIT)
  if (res.error) return null
  const match = ((res.data ?? []) as Array<Record<string, unknown>>).find(
    (row) =>
      row.category === key.category &&
      row.preference === key.preference &&
      (row.profile_id ?? null) === key.profileId &&
      (row.channel ?? null) === key.channel &&
      (row.objective ?? null) === key.objective,
  )
  return match ? String(match.id) : null
}

/**
 * Record one advisory preference. Idempotent on `source_feedback_id` (the
 * audit link) and on the natural key, so a retried approval never stacks.
 */
export async function recordCommunicationPreference(
  client: DbClient,
  auth: AuthContext,
  input: {
    profileId?: string | null
    channel?: string | null
    objective?: string | null
    category: LearningCategory
    preference: string
    sourceFeedbackId?: string | null
  },
): Promise<{ ok: true; id: string; created: boolean } | { ok: false; error: string }> {
  if (!isLearningCategory(input.category)) return { ok: false, error: 'Unknown preference category.' }
  const preference = clip(input.preference, PREFERENCE_MAX_CHARS)
  if (!preference) return { ok: false, error: 'A preference is required.' }
  const profileId = nullable(input.profileId)
  const channel = nullable(input.channel)
  const objective = nullable(input.objective)
  const sourceFeedbackId = nullable(input.sourceFeedbackId)

  if (sourceFeedbackId) {
    const res = await client
      .from('communication_preferences')
      .select('id')
      .eq('organization_id', auth.orgId)
      .eq('source_feedback_id', sourceFeedbackId)
      .limit(1)
    if (res.error) return { ok: false, error: 'Could not read existing preferences.' }
    const existing = ((res.data ?? []) as Array<{ id: string }>)[0]
    if (existing) return { ok: true, id: existing.id, created: false }
  }

  const duplicate = await findActiveMatch(client, auth.orgId, { profileId, channel, objective, category: input.category, preference })
  if (duplicate) return { ok: true, id: duplicate, created: false }

  const inserted = await client
    .from('communication_preferences')
    .insert({
      organization_id: auth.orgId,
      profile_id: profileId,
      channel,
      objective,
      category: input.category,
      preference,
      source_feedback_id: sourceFeedbackId,
      status: 'ACTIVE',
      created_by: auth.repId,
    })
    .select('id')
    .single()
  if (inserted.error) {
    // Race backstop: the partial unique index rejected a concurrent insert.
    const raced = await findActiveMatch(client, auth.orgId, { profileId, channel, objective, category: input.category, preference })
    if (raced) return { ok: true, id: raced, created: false }
    return { ok: false, error: 'Could not record the preference.' }
  }
  const id = (inserted.data as { id: string } | null)?.id
  if (!id) return { ok: false, error: 'Could not record the preference.' }
  return { ok: true, id, created: true }
}

/**
 * Retrieve ACTIVE preferences for the org, most-specific scope first, bounded
 * by count and by the rendered character ceiling. REVOKED rows are never
 * returned, so they can never reach a prompt.
 */
export async function retrieveCommunicationPreferences(
  client: DbClient,
  auth: AuthContext,
  filter: { profileId?: string | null; channel?: string | null; objective?: string | null; limit?: number },
): Promise<CommunicationPreference[]> {
  const limit = normalizeLimit(filter.limit)
  const profileId = nullable(filter.profileId)
  const channel = nullable(filter.channel)
  const objective = nullable(filter.objective)

  const res = await client
    .from('communication_preferences')
    .select('id, profile_id, channel, objective, category, preference, created_at')
    .eq('organization_id', auth.orgId)
    .eq('status', 'ACTIVE')
    .limit(CANDIDATE_FETCH_LIMIT)
  if (res.error) return []

  const applicable = ((res.data ?? []) as Array<Record<string, unknown>>).filter(
    (row) =>
      matchesScope((row.profile_id as string | null) ?? null, profileId)
      && matchesScope((row.channel as string | null) ?? null, channel)
      && matchesScope((row.objective as string | null) ?? null, objective),
  )
  applicable.sort((a, b) => {
    const score = specificity(b, { profileId, channel, objective }) - specificity(a, { profileId, channel, objective })
    if (score !== 0) return score
    const created = String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''))
    if (created !== 0) return created
    // Equal scope and timestamp must not depend on DB row order.
    return String(a.id ?? '').localeCompare(String(b.id ?? ''))
  })

  const out: CommunicationPreference[] = []
  let rendered = ''
  for (const row of applicable) {
    if (out.length >= limit) break
    const preference = clip(String(row.preference ?? ''), PREFERENCE_MAX_CHARS)
    if (!preference) continue
    const piece = `${String(row.category)}: ${preference}`
    const next = out.length === 0 ? piece : `${rendered}; ${piece}`
    if (next.length > LEARNED_PREFERENCE_CHARS) break
    rendered = next
    out.push({ id: String(row.id), category: row.category as LearningCategory, preference })
  }
  return out
}

/**
 * Revoke a preference. The row is retained for audit and becomes invisible to
 * retrieval; nothing is deleted.
 */
export async function revokeCommunicationPreference(
  client: DbClient,
  auth: AuthContext,
  id: string,
): Promise<{ ok: boolean }> {
  const res = await client
    .from('communication_preferences')
    .update({ status: 'REVOKED', revoked_at: new Date().toISOString(), revoked_by: auth.repId })
    .eq('id', id)
    .eq('organization_id', auth.orgId)
    .select('id')
    .maybeSingle()
  if (res.error) return { ok: false }
  return { ok: Boolean(res.data) }
}
