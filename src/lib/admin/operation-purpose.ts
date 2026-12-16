/**
 * Business-function labels for AI operations. Pure — imported by both the
 * server loader and the client timeline, so it must not pull in server modules.
 */

/** Human label for a business function, from the job kind or trace task class. */
export function operationPurposeLabel(value: string): string {
  const key = value.trim()
  if (!key) return 'Unknown'
  const known: Record<string, string> = {
    DISCOVER_PROSPECTS: 'Prospect research',
    CONTENT_RESEARCH: 'Content research',
    EXECUTIVE_BRIEF: 'Executive brief',
    EVALUATE_REP_DAY: 'Day evaluation',
    EVALUATE_FOLLOWUP: 'Follow-up evaluation',
    PREPARE_CARRYOVER: 'Carryover preparation',
    CLOSE_MISSED_DAY: 'Missed-day close',
    EMIT_WARNING: 'Warning',
    EMIT_ESCALATION: 'Escalation',
    OPEN_DAY: 'Day open',
    ENQUEUE_EMAIL: 'Email enqueue',
    SEND_EMAIL: 'Email send',
    SEND_FOLLOWUP: 'Follow-up send',
    RETRY_EMAIL: 'Email retry',
    PROCESS_INBOUND_EMAIL: 'Inbound email',
    SYNC_MAILBOX: 'Mailbox sync',
    BRAIN_DIGEST: 'Brain digest',
    DAILY_GROWTH_CYCLE: 'Growth cycle',
  }
  if (known[key]) return known[key]
  // Trace task classes are snake_case; title-case them rather than inventing one.
  return key
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase())
}
