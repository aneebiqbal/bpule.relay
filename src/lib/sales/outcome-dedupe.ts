/**
 * Historical outcome-duplicate audit.
 *
 * V14.1 added `outcomes.event_key` and a partial unique index, so new writes
 * are idempotent. Historical rows predate the key and can hold several rows for
 * one real event (the same reply recorded by the LinkedIn paste and the email
 * webhook). Those rows are history: this module only describes them.
 *
 * The audit is evidence-only and never mutates a row. It groups by the same
 * canonical key the live index uses — (lead, stage, UTC day) — and names the
 * row a future, separately-approved data migration would keep. A dedupe that
 * deletes or rewrites history must be a logged, reversible migration with a
 * backup; it is deliberately not automated here.
 */
import { outcomeEventDay } from './outcome-events'

export interface OutcomeHistoryRow {
  id: string
  organizationId?: string | null
  leadId: string | null
  stage: string | null
  occurredAt?: string | null
  eventKey?: string | null
}

export interface DuplicateOutcomeGroup {
  /** Canonical group key: lead + stage + UTC day. */
  key: string
  leadId: string
  stage: string
  day: string
  /** Row a future approved migration would keep (earliest event, then id). */
  keepId: string
  /** Rows a future approved migration would fold into `keepId`. */
  duplicateIds: string[]
  rows: Array<{ id: string; occurredAt: string | null; eventKey: string | null }>
  reason: string
}

export interface OutcomeDedupePlan {
  groups: DuplicateOutcomeGroup[]
  duplicateRows: number
  keepRows: number
  /** Explicit contract: the plan describes history, it never changes it. */
  mutatesHistory: false
}

function idOf(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.length > 0
}

/**
 * Group historical outcome rows by the canonical event key and return every
 * group with more than one row. Rows without a lead or stage are ignored: they
 * cannot be attributed to a real event.
 */
export function auditDuplicateOutcomes(rows: readonly OutcomeHistoryRow[]): DuplicateOutcomeGroup[] {
  const byKey = new Map<string, OutcomeHistoryRow[]>()
  for (const row of rows) {
    if (!idOf(row.leadId) || !idOf(row.stage)) continue
    const day = outcomeEventDay(row.occurredAt ?? '')
    const key = `${row.leadId}:${row.stage}:${day}`
    const list = byKey.get(key) ?? []
    list.push(row)
    byKey.set(key, list)
  }

  const groups: DuplicateOutcomeGroup[] = []
  for (const [key, list] of byKey) {
    if (list.length < 2) continue
    const sorted = [...list].sort((a, b) => {
      const at = a.occurredAt ? Date.parse(a.occurredAt) : Number.POSITIVE_INFINITY
      const bt = b.occurredAt ? Date.parse(b.occurredAt) : Number.POSITIVE_INFINITY
      if (at !== bt) return at - bt
      return a.id.localeCompare(b.id)
    })
    groups.push({
      key,
      leadId: sorted[0].leadId!,
      stage: sorted[0].stage!,
      day: outcomeEventDay(sorted[0].occurredAt ?? ''),
      keepId: sorted[0].id,
      duplicateIds: sorted.slice(1).map((row) => row.id),
      rows: sorted.map((row) => ({ id: row.id, occurredAt: row.occurredAt ?? null, eventKey: row.eventKey ?? null })),
      reason: 'Same lead, stage and UTC day recorded more than once before the outcome event key existed.',
    })
  }
  return groups.sort((a, b) => a.key.localeCompare(b.key))
}

export function buildOutcomeDedupePlan(rows: readonly OutcomeHistoryRow[]): OutcomeDedupePlan {
  const groups = auditDuplicateOutcomes(rows)
  return {
    groups,
    duplicateRows: groups.reduce((sum, group) => sum + group.duplicateIds.length, 0),
    keepRows: groups.length,
    mutatesHistory: false,
  }
}

/** Human-readable evidence for a dry-run report. */
export function formatOutcomeDedupePlan(plan: OutcomeDedupePlan): string {
  if (plan.groups.length === 0) return 'No historical duplicate outcome events found.'
  const lines = plan.groups.map((group) => {
    const rows = group.rows
      .map((row) => `    ${row.id}  occurred_at=${row.occurredAt ?? 'null'}  event_key=${row.eventKey ?? 'null'}`)
      .join('\n')
    return `${group.key}\n  keep: ${group.keepId}\n  duplicates: ${group.duplicateIds.join(', ')}\n${rows}`
  })
  return [
    `${plan.groups.length} duplicate group(s), ${plan.duplicateRows} foldable row(s), ${plan.keepRows} keeper(s).`,
    'Evidence only: no row was changed. A future approved migration must back up outcomes first.',
    '',
    ...lines,
  ].join('\n')
}
