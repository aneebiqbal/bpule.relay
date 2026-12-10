/**
 * Canonical outcome-event recording.
 *
 * `outcomes` is the append-only record of a lead reaching a sales stage. A
 * double submit of the same inbound reply (two clicks, a retry, the LinkedIn
 * paste plus the email webhook) must not create two rows for one real event.
 *
 * One canonical event is `(lead_id, stage, UTC day)`, stored as `event_key`
 * and arbitrated by the partial unique index from
 * `20261220000000_v141_outcome_event_key.sql`. Repeats on the same day are
 * dropped with ON CONFLICT DO NOTHING; a later reply on another day is a new
 * event and still records.
 */
import type { DbClient } from '@/lib/db/types'

/** UTC calendar day (`YYYY-MM-DD`) of an instant. */
export function outcomeEventDay(occurredAt: string): string {
  const ms = new Date(occurredAt).getTime()
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : 'unknown'
}

/** Stable key for one canonical outcome event: lead + stage + UTC day. */
export function outcomeEventKey(leadId: string, stage: string, occurredAt: string): string {
  return `${leadId}:${stage}:${outcomeEventDay(occurredAt)}`
}

function isMissingColumnError(err: unknown): boolean {
  const code = (err as { code?: string }).code ?? ''
  const message = ((err as { message?: string }).message ?? '').toLowerCase()
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    /column .+ does not exist|schema cache/i.test(message)
  )
}

/**
 * Insert one canonical outcome event, idempotently.
 *
 * The first write wins; a repeated key is a no-op. If the event_key column is
 * not on this database yet (migration not applied) it falls back to the legacy
 * insert so a reply is never lost — idempotency then depends on the migration.
 */
export async function recordOutcomeEvent(
  client: DbClient,
  input: { organizationId: string; leadId: string; stage: string; occurredAt: string },
): Promise<void> {
  const payload: Record<string, unknown> = {
    organization_id: input.organizationId,
    lead_id: input.leadId,
    stage: input.stage,
    occurred_at: input.occurredAt,
    event_key: outcomeEventKey(input.leadId, input.stage, input.occurredAt),
  }

  const { error } = await client
    .from('outcomes')
    .upsert(payload, { ignoreDuplicates: true })
  if (!error) return
  // A concurrent writer committed the same key first; the unique index won.
  if ((error as { code?: string }).code === '23505') return

  if (isMissingColumnError(error)) {
    const legacy: Record<string, unknown> = { ...payload }
    delete legacy.event_key
    const { error: legacyError } = await client.from('outcomes').insert(legacy)
    if (legacyError) throw legacyError
    return
  }

  throw error
}
