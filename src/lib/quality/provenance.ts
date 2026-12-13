/**
 * Message provenance — only what the record states.
 *
 * `messages.model_used` is the recorded generation model; `send_disposition`
 * is the recorded human editing outcome (SENT_UNCHANGED | LIGHT_EDIT |
 * HEAVY_EDIT | REJECTED). Neither is ever inferred: a message with no recorded
 * model and no recorded disposition is "unrecorded", never "human-written".
 */

export const MESSAGE_EDITING_DISPOSITIONS = ['SENT_UNCHANGED', 'LIGHT_EDIT', 'HEAVY_EDIT', 'REJECTED'] as const
export type MessageEditingDisposition = (typeof MESSAGE_EDITING_DISPOSITIONS)[number]

export interface MessageProvenanceRow {
  model_used?: string | null
  send_disposition?: string | null
}

export interface MessageProvenance {
  model: string | null
  editing: MessageEditingDisposition | null
  aiGenerated: boolean
  humanEdited: boolean
  sentUnchanged: boolean
  rejected: boolean
  unrecorded: boolean
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function deriveMessageProvenance(row: MessageProvenanceRow): MessageProvenance {
  const model = nonEmpty(row.model_used)
  const rawEditing = nonEmpty(row.send_disposition)
  const editing =
    rawEditing && (MESSAGE_EDITING_DISPOSITIONS as readonly string[]).includes(rawEditing)
      ? (rawEditing as MessageEditingDisposition)
      : null
  const aiGenerated = model !== null
  return {
    model,
    editing,
    aiGenerated,
    humanEdited: editing === 'LIGHT_EDIT' || editing === 'HEAVY_EDIT',
    sentUnchanged: editing === 'SENT_UNCHANGED',
    rejected: editing === 'REJECTED',
    unrecorded: !aiGenerated && editing === null,
  }
}

/** One-line provenance label, or null when the record states nothing. */
export function provenanceLabel(provenance: MessageProvenance): string | null {
  const model = provenance.model ? ` · ${provenance.model}` : ''
  if (provenance.aiGenerated && provenance.humanEdited) return `AI-generated · human-edited${model}`
  if (provenance.aiGenerated && provenance.sentUnchanged) return `AI-generated · sent unchanged${model}`
  if (provenance.aiGenerated) return `AI-generated${model}`
  if (provenance.humanEdited) return 'Human-edited'
  if (provenance.sentUnchanged) return 'Sent unchanged'
  if (provenance.rejected) return 'Rejected'
  return null
}

/** Channel vocabulary derived from the stored message type (same mapping as feedback.ts). */
export function deriveChannel(type: string | null | undefined): 'linkedin' | 'upwork' | 'email' {
  if (type === 'upwork') return 'upwork'
  if (type === 'email') return 'email'
  return 'linkedin'
}

export const CHANNEL_LABELS: Record<'linkedin' | 'upwork' | 'email', string> = {
  linkedin: 'LinkedIn',
  upwork: 'Upwork',
  email: 'Email',
}
