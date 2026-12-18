/**
 * Profile revision authority.
 *
 * A material change to the professional dossier bumps `profiles.revision`,
 * invalidates the derived AI context, and writes one durable `activity_log`
 * event. Every cached job match records the revision it was computed from, so
 * a bump is what makes discovery, matching and proposals re-read the dossier.
 *
 * This is not a second profile-versioning system: the revision is a counter on
 * the canonical `profiles` row, and the audit trail is the existing
 * `activity_log`. The V20.4 optimization versions remain the item-level history.
 */
import type { DbClient } from '@/lib/db/types'

export interface ProfileRevisionEvent {
  eventType: string
  actorId?: string | null
  metadata?: Record<string, unknown>
  /** Default true: a material change makes the derived AI context stale. */
  invalidateAiContext?: boolean
}

export async function bumpProfileRevision(
  client: DbClient,
  orgId: string,
  profileId: string,
  event: ProfileRevisionEvent,
): Promise<number | null> {
  const invalidate = event.invalidateAiContext !== false
  const result = await client.raw!<{ revision: number }[]>(
    `update profiles
     set revision = coalesce(revision, 1) + 1,
         updated_at = now(),
         ai_context = case when ? then '{}'::jsonb else ai_context end,
         ai_context_generated_at = case when ? then null else ai_context_generated_at end,
         ai_context_revision = case when ? then null else ai_context_revision end
     where id = ? and organization_id = ?
     returning revision`,
    [invalidate, invalidate, invalidate, profileId, orgId],
  )
  if (result.error) throw new Error(result.error.message)
  const revision = result.data?.[0]?.revision ?? null
  const { error } = await client.from('activity_log').insert({
    organization_id: orgId,
    event_type: event.eventType,
    actor_id: event.actorId ?? null,
    target_type: 'profile',
    target_id: profileId,
    metadata: event.metadata ?? {},
  })
  if (error) throw error
  return revision
}
