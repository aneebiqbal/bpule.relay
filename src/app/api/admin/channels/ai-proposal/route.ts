import { NextResponse } from 'next/server'
import { getAuthContext, can } from '@/lib/auth/organization'
import { buildFastStructuredChain } from '@/lib/ai/routing'
import { structuredJsonChain } from '@/lib/ai/provider'
import { hasProvider } from '@/lib/ai/config'
import { COUNTING_MODES, EVIDENCE_POLICIES, OPERATION_MODES } from '@/lib/execution/activity-catalog'
import type { ChannelTemplate } from '@/lib/execution/activity-catalog'

export const dynamic = 'force-dynamic'

/**
 * AI-assisted channel configuration.
 *
 * The model only PROPOSES. Every proposal is validated deterministically
 * against the closed catalog vocabulary before it is returned, and an
 * administrator reviews and approves each activity. When no provider is
 * configured the limitation is reported and manual creation is unaffected.
 */

interface ProposalActivity {
  key: string
  label: string
  description?: string
  counting_mode?: string
  evidence_policy?: string
  targetable?: boolean
  effort_minutes?: number
}

interface Proposal {
  activities: ProposalActivity[]
  template?: ChannelTemplate
  operation_mode?: string
  note?: string
}

const KEY_PATTERN = /^[a-z][a-z0-9_]{0,47}$/

export function validateProposal(raw: unknown): { ok: true; proposal: Proposal } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, error: 'Proposal is not an object.' }
  const activities = (raw as Record<string, unknown>).activities
  if (!Array.isArray(activities) || activities.length === 0) return { ok: false, error: 'No activities proposed.' }
  if (activities.length > 20) return { ok: false, error: 'Too many activities proposed.' }

  const seen = new Set<string>()
  const clean: ProposalActivity[] = []
  for (const [index, entry] of activities.entries()) {
    if (typeof entry !== 'object' || entry === null) return { ok: false, error: `Activity ${index + 1} is malformed.` }
    const row = entry as Record<string, unknown>
    const key = typeof row.key === 'string' ? row.key.trim() : ''
    const label = typeof row.label === 'string' ? row.label.trim() : ''
    if (!KEY_PATTERN.test(key)) return { ok: false, error: `${key || index + 1} is not a valid activity key.` }
    if (seen.has(key)) return { ok: false, error: `Duplicate activity ${key}.` }
    seen.add(key)
    if (label.length === 0 || label.length > 80) return { ok: false, error: `${key} needs a label under 80 characters.` }
    const countingMode = typeof row.counting_mode === 'string' ? row.counting_mode : ''
    if (!COUNTING_MODES.includes(countingMode as never)) return { ok: false, error: `${key} has an unknown counting mode.` }
    const evidencePolicy = typeof row.evidence_policy === 'string' ? row.evidence_policy : ''
    if (!EVIDENCE_POLICIES.includes(evidencePolicy as never)) return { ok: false, error: `${key} has an unknown evidence policy.` }
    const effort = Number(row.effort_minutes ?? 5)
    clean.push({
      key,
      label,
      description: typeof row.description === 'string' ? row.description.slice(0, 240) : undefined,
      counting_mode: countingMode,
      evidence_policy: evidencePolicy,
      targetable: row.targetable !== false,
      effort_minutes: Number.isFinite(effort) && effort > 0 ? Math.round(effort) : 5,
    })
  }

  const operationMode = typeof (raw as Record<string, unknown>).operation_mode === 'string'
    ? (raw as Record<string, unknown>).operation_mode as string
    : 'manual_evidence'
  if (!OPERATION_MODES.includes(operationMode as never)) return { ok: false, error: 'Unknown operation mode.' }

  return {
    ok: true,
    proposal: {
      activities: clean,
      operation_mode: operationMode,
      note: typeof (raw as Record<string, unknown>).note === 'string' ? String((raw as Record<string, unknown>).note) : undefined,
    },
  }
}

/** A deterministic keyword proposal used only to report the limitation. */
function keywordProposal(description: string): Proposal {
  const text = description.toLowerCase()
  const activities: ProposalActivity[] = []
  if (/\b(outreach|cold|prospect|lead|connect)\b/.test(text)) {
    activities.push({ key: 'prospect_extracted', label: 'Prospects extracted', counting_mode: 'distinct_prospect', evidence_policy: 'internal_record', targetable: true, effort_minutes: 2 })
  }
  if (/\b(proposal|pitch|offer)\b/.test(text)) {
    activities.push({ key: 'proposal_sent', label: 'Proposals sent', counting_mode: 'completed_task', evidence_policy: 'internal_record', targetable: false, effort_minutes: 20 })
  }
  if (/\b(reply|inbox|message|dm)\b/.test(text)) {
    activities.push({ key: 'reply_handled', label: 'Replies handled', counting_mode: 'unique_verified_event', evidence_policy: 'human_confirmation', targetable: false, effort_minutes: 3 })
  }
  if (activities.length === 0) {
    activities.push({ key: 'other', label: 'Other verified work', counting_mode: 'completed_task', evidence_policy: 'internal_record', targetable: true, effort_minutes: 5 })
  }
  return { activities, operation_mode: 'manual_evidence', note: 'Keyword fallback — review before use.' }
}

const SYSTEM = [
  'You design a business execution channel for a sales operations product.',
  'Propose 3-6 concrete activities a representative performs on this channel.',
  'Keys must be lowercase snake_case. Counting modes and evidence policies must',
  'come from the supplied vocabulary. Never invent a mode or policy.',
].join(' ')

export async function POST(request: Request) {
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!can(ctx, 'MANAGE_TEAM_TARGETS') && !can(ctx, 'MANAGE_REVENUE_IDENTITIES')) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }
  const body = await request.json().catch(() => null)
  const description = typeof body?.description === 'string' ? body.description.trim() : ''
  if (description.length < 8) return NextResponse.json({ error: 'Describe the channel first.' }, { status: 400 })

  if (!hasProvider()) {
    const proposal = keywordProposal(description)
    return NextResponse.json({
      source: 'unavailable',
      reason: 'No AI provider is configured. Manual creation is unaffected; this is a deterministic keyword fallback.',
      ...validateProposal(proposal),
    })
  }

  try {
    const result = await structuredJsonChain<Record<string, unknown>>(buildFastStructuredChain(), {
      system: SYSTEM,
      user: `Channel description: ${description}\n\nCounting modes: ${COUNTING_MODES.join(', ')}\nEvidence policies: ${EVIDENCE_POLICIES.join(', ')}\nOperation modes: ${OPERATION_MODES.join(', ')}`,
      schema: {
        type: 'object',
        properties: {
          activities: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                key: { type: 'string' },
                label: { type: 'string' },
                description: { type: 'string' },
                counting_mode: { type: 'string' },
                evidence_policy: { type: 'string' },
                targetable: { type: 'boolean' },
                effort_minutes: { type: 'number' },
              },
              required: ['key', 'label', 'counting_mode', 'evidence_policy'],
            },
          },
          operation_mode: { type: 'string' },
          note: { type: 'string' },
        },
        required: ['activities'],
      },
      schemaName: 'channel_configuration',
      organizationId: ctx.orgId,
    })
    const validated = validateProposal(result.data)
    if (!validated.ok) return NextResponse.json({ source: 'rejected', error: validated.error }, { status: 422 })
    return NextResponse.json({ source: 'ai', proposal: validated.proposal, host: result.host })
  } catch (error) {
    const proposal = keywordProposal(description)
    const validated = validateProposal(proposal)
    return NextResponse.json({
      source: 'unavailable',
      reason: error instanceof Error ? error.message : 'AI provider unavailable.',
      ...validated,
    })
  }
}
