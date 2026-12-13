/**
 * Message Quality Review — directory loader.
 *
 * Reads the canonical authorities only: `messages`, `message_feedback`,
 * `communication_preferences`, `leads`, `reps`, `profiles`. Nothing here
 * writes and nothing here invents a quality score. The directory is outbound
 * messages and drafts (the reviewable set); inbound replies are used only to
 * answer "did the client respond?".
 */
import type { DbClient } from '@/lib/db/types'
import type { AuthContext } from '@/lib/auth/organization'
import type { OperationalScope } from '@/lib/operations/scope'
import { chunkedIn } from '@/lib/supabase/chunked-in'
import { deriveBusinessOutcome } from '@/lib/relay/feedback'
import { retrieveCommunicationPreferences } from '@/lib/relay/learning'
import { FEEDBACK_CATEGORY_LABELS, isFeedbackCategory } from '@/lib/relay/feedback-categories'
import { CHANNEL_LABELS, deriveChannel, deriveMessageProvenance, type MessageProvenance } from './provenance'
import {
  QUALITY_SAMPLE_LIMIT,
  deriveQualityIntelligence,
  type QualityFeedbackSignal,
  type QualityIntelligence,
} from './intelligence'

const MESSAGE_COLUMNS = [
  'id', 'lead_id', 'rep_id', 'type', 'direction', 'draft_text', 'sent_text', 'sent_at',
  'created_at', 'model_used', 'original_draft', 'send_disposition', 'sender_profile_id',
  'sender_attribution_status', 'revenue_identity_id',
].join(', ')
const FEEDBACK_COLUMNS = [
  'id', 'message_id', 'lead_id', 'rep_id', 'signal_type', 'category', 'reason', 'status',
  'approved_text', 'coaching_note', 'reviewed_by', 'created_at', 'reviewed_at',
].join(', ')

/** Bounded fetch: a directory page never reads an unbounded history. */
const DIRECTORY_FETCH_LIMIT = 400
const PREFERENCE_LIMIT = 20

export type MessageStateFilter = 'all' | 'draft' | 'sent'
export type FlaggedFilter = 'all' | 'flagged' | 'unflagged'
export type ReviewedFilter = 'all' | 'reviewed' | 'unreviewed'
export type ResponseFilter = 'all' | 'responded' | 'awaiting'
export type OutcomeFilter = 'all' | 'won' | 'lost' | 'replied' | 'open'

export interface QualityFilters {
  repId: string | null
  profileId: string | null
  channel: string | null
  recipient: string | null
  from: string | null
  to: string | null
  state: MessageStateFilter
  flagged: FlaggedFilter
  reviewed: ReviewedFilter
  response: ResponseFilter
  outcome: OutcomeFilter
  limit: number
}

export const QUALITY_DEFAULT_LIMIT = 60
export const QUALITY_LIMITS = [30, 60, 120] as const

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}

export function parseQualityFilters(sp: Record<string, string | string[] | undefined>): QualityFilters {
  const from = first(sp.from)
  const to = first(sp.to)
  const limitRaw = Number(first(sp.limit))
  return {
    repId: first(sp.rep) || null,
    profileId: first(sp.profile) || null,
    channel: first(sp.channel) || null,
    recipient: first(sp.recipient)?.trim() || null,
    from: from && DATE_RE.test(from) ? from : null,
    to: to && DATE_RE.test(to) ? to : null,
    state: oneOf(first(sp.state), ['all', 'draft', 'sent'] as const, 'all'),
    flagged: oneOf(first(sp.flagged), ['all', 'flagged', 'unflagged'] as const, 'all'),
    reviewed: oneOf(first(sp.reviewed), ['all', 'reviewed', 'unreviewed'] as const, 'all'),
    response: oneOf(first(sp.response), ['all', 'responded', 'awaiting'] as const, 'all'),
    outcome: oneOf(first(sp.outcome), ['all', 'won', 'lost', 'replied', 'open'] as const, 'all'),
    limit: Number.isFinite(limitRaw) ? Math.max(1, Math.min(200, Math.floor(limitRaw))) : QUALITY_DEFAULT_LIMIT,
  }
}

export interface QualityFeedbackView {
  id: string
  category: string | null
  categoryLabel: string | null
  reason: string
  status: 'OPEN' | 'APPROVED' | 'DISMISSED'
  approvedText: string | null
  coachingNote: string | null
  reviewedBy: string | null
  createdAt: string
  reviewedAt: string | null
}

export interface QualityMessageRow {
  id: string
  leadId: string
  leadCompany: string
  leadContact: string | null
  repId: string | null
  repName: string | null
  profileId: string | null
  profileName: string | null
  profilePlatform: string | null
  type: string
  channel: 'linkedin' | 'upwork' | 'email'
  state: 'draft' | 'sent'
  body: string
  sentAt: string | null
  createdAt: string
  model: string | null
  sendDisposition: string | null
  provenance: MessageProvenance
  flagged: boolean
  feedback: QualityFeedbackView[]
  feedbackStatus: 'OPEN' | 'APPROVED' | 'DISMISSED' | null
  reviewed: boolean
  hasResponse: boolean
  outcome: 'won' | 'lost' | 'replied' | 'open'
  href: string
}

export interface QualityOption {
  value: string
  label: string
}

export interface QualityPreferenceView {
  id: string
  category: string
  categoryLabel: string
  preference: string
}

export interface QualityWorkspaceOptions {
  reps: QualityOption[]
  profiles: QualityOption[]
  channels: QualityOption[]
}

export interface QualityWorkspacePayload {
  filters: QualityFilters
  rows: QualityMessageRow[]
  intelligence: QualityIntelligence
  preferences: QualityPreferenceView[]
  options: QualityWorkspaceOptions
  total: number
  truncated: boolean
  unavailable: boolean
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

function emptyIntelligence(): QualityIntelligence {
  return deriveQualityIntelligence({ feedback: [], messages: [], preferences: [] })
}

function emptyPayload(filters: QualityFilters): QualityWorkspacePayload {
  return {
    filters,
    rows: [],
    intelligence: emptyIntelligence(),
    preferences: [],
    options: { reps: [], profiles: [], channels: [] },
    total: 0,
    truncated: false,
    unavailable: true,
  }
}

export async function loadQualityWorkspace(
  client: DbClient,
  auth: AuthContext,
  scope: OperationalScope,
  filters: QualityFilters,
): Promise<QualityWorkspacePayload> {
  try {
    let messageQuery = client
      .from('messages')
      .select(MESSAGE_COLUMNS)
      .eq('organization_id', auth.orgId)
      .eq('direction', 'outbound')
      .order('created_at', { ascending: false })
    if (scope.repIds !== null) messageQuery = messageQuery.in('rep_id', scope.repIds)
    const messageRes = await messageQuery.limit(DIRECTORY_FETCH_LIMIT)
    if (messageRes.error) throw messageRes.error
    const messages = (messageRes.data ?? []) as Array<Record<string, unknown>>

    const messageIds = messages.map((row) => String(row.id))
    const leadIds = [...new Set(messages.map((row) => String(row.lead_id)))]

    const [repRows, profileRows, preferences] = await Promise.all([
      scope.repIds === null
        ? client.from('reps').select('id, name').eq('organization_id', auth.orgId).limit(500)
        : client.from('reps').select('id, name').eq('organization_id', auth.orgId).in('id', scope.repIds).limit(500),
      client.from('profiles').select('id, rep_id, platform, label, display_name, full_name').eq('organization_id', auth.orgId).limit(500),
      retrieveCommunicationPreferences(client, auth, { limit: PREFERENCE_LIMIT }),
    ])
    if (repRows.error) throw repRows.error
    if (profileRows.error) throw profileRows.error

    const leadRows: Array<Record<string, unknown>> = leadIds.length
      ? await chunkedIn(leadIds, (chunk) =>
          client.from('leads').select('id, company, contact_name, status, owner_rep_id').eq('organization_id', auth.orgId).in('id', chunk),
        )
      : []
    const feedbackRows: Array<Record<string, unknown>> = messageIds.length
      ? await chunkedIn(messageIds, (chunk) =>
          client.from('message_feedback').select(FEEDBACK_COLUMNS).eq('organization_id', auth.orgId).in('message_id', chunk),
        )
      : []
    const inboundRows: Array<Record<string, unknown>> = leadIds.length
      ? await chunkedIn(leadIds, (chunk) =>
          client
            .from('messages')
            .select('lead_id')
            .eq('organization_id', auth.orgId)
            .eq('direction', 'inbound')
            .in('lead_id', chunk)
            .limit(500),
        )
      : []

    const repById = new Map(
      ((repRows.data ?? []) as Array<Record<string, unknown>>).map((row) => [String(row.id), str(row.name) ?? 'Unknown rep']),
    )
    const profileById = new Map(
      (profileRows.data ?? []).map((row) => [String(row.id), row as Record<string, unknown>]),
    )
    const leadById = new Map(leadRows.map((row) => [String(row.id), row as Record<string, unknown>]))
    const feedbackByMessage = new Map<string, Array<Record<string, unknown>>>()
    for (const row of feedbackRows) {
      const key = String(row.message_id)
      const list = feedbackByMessage.get(key) ?? []
      list.push(row)
      feedbackByMessage.set(key, list)
    }
    const respondedLeadIds = new Set(inboundRows.map((row) => String(row.lead_id)))

    const feedbackSignals: QualityFeedbackSignal[] = feedbackRows.map((row) => ({
      id: String(row.id),
      message_id: String(row.message_id),
      rep_id: String(row.rep_id),
      category: isFeedbackCategory(row.category) ? row.category : null,
      status: (row.status as QualityFeedbackSignal['status']) ?? 'OPEN',
      signal_type: (row.signal_type as QualityFeedbackSignal['signal_type']) ?? 'HUMAN_PREFERENCE',
      created_at: String(row.created_at ?? ''),
      reviewed_at: str(row.reviewed_at),
    }))

    const messageFacts = messages.map((row) => ({
      id: String(row.id),
      lead_id: String(row.lead_id),
      rep_id: str(row.rep_id),
      type: str(row.type),
      model_used: str(row.model_used),
      send_disposition: str(row.send_disposition),
      created_at: String(row.created_at ?? ''),
    }))

    const preferenceFacts = preferences.map((row) => ({ id: row.id, category: row.category, status: 'ACTIVE' as const }))
    const intelligence = deriveQualityIntelligence({
      feedback: feedbackSignals,
      messages: messageFacts,
      preferences: preferenceFacts,
      sampleSize: QUALITY_SAMPLE_LIMIT,
    })

    const matches = (row: Record<string, unknown>): boolean => {
      const id = String(row.id)
      const repId = str(row.rep_id)
      if (filters.repId && repId !== filters.repId) return false
      const profileId = str(row.sender_profile_id)
      if (filters.profileId && profileId !== filters.profileId) return false
      if (filters.channel && deriveChannel(str(row.type)) !== filters.channel) return false
      if (filters.recipient) {
        const lead = leadById.get(String(row.lead_id))
        const haystack = `${str(lead?.contact_name) ?? ''} ${str(lead?.company) ?? ''}`.toLowerCase()
        if (!haystack.includes(filters.recipient.toLowerCase())) return false
      }
      const day = (str(row.sent_at) ?? str(row.created_at) ?? '').slice(0, 10)
      if (filters.from && day < filters.from) return false
      if (filters.to && day > filters.to) return false
      const state = str(row.sent_text) ? 'sent' : 'draft'
      if (filters.state !== 'all' && state !== filters.state) return false
      const feedback = feedbackByMessage.get(id) ?? []
      const flagged = feedback.length > 0
      if (filters.flagged === 'flagged' && !flagged) return false
      if (filters.flagged === 'unflagged' && flagged) return false
      const reviewed = feedback.some((f) => f.status !== 'OPEN')
      if (filters.reviewed === 'reviewed' && !reviewed) return false
      if (filters.reviewed === 'unreviewed' && reviewed) return false
      const hasResponse = respondedLeadIds.has(String(row.lead_id))
      if (filters.response === 'responded' && !hasResponse) return false
      if (filters.response === 'awaiting' && hasResponse) return false
      const outcome = deriveBusinessOutcome(str(leadById.get(String(row.lead_id))?.status))
      if (filters.outcome !== 'all' && outcome !== filters.outcome) return false
      return true
    }

    const filtered = messages.filter(matches)
    const page = filtered.slice(0, filters.limit)

    const rows: QualityMessageRow[] = page.map((row) => {
      const id = String(row.id)
      const lead = leadById.get(String(row.lead_id))
      const profile = profileById.get(String(row.sender_profile_id ?? '')) ?? null
      const feedback: QualityFeedbackView[] = (feedbackByMessage.get(id) ?? []).map((f) => ({
        id: String(f.id),
        category: isFeedbackCategory(f.category) ? f.category : null,
        categoryLabel: isFeedbackCategory(f.category) ? FEEDBACK_CATEGORY_LABELS[f.category] : null,
        reason: String(f.reason ?? ''),
        status: (f.status as QualityFeedbackView['status']) ?? 'OPEN',
        approvedText: str(f.approved_text),
        coachingNote: str(f.coaching_note),
        reviewedBy: str(f.reviewed_by) ? repById.get(String(f.reviewed_by)) ?? null : null,
        createdAt: String(f.created_at ?? ''),
        reviewedAt: str(f.reviewed_at),
      }))
      return {
        id,
        leadId: String(row.lead_id),
        leadCompany: str(lead?.company) ?? 'Unknown lead',
        leadContact: str(lead?.contact_name),
        repId: str(row.rep_id),
        repName: repById.get(String(row.rep_id ?? '')) ?? null,
        profileId: str(row.sender_profile_id),
        profileName: str(profile?.display_name) ?? str(profile?.full_name) ?? str(profile?.label) ?? null,
        profilePlatform: str(profile?.platform),
        type: str(row.type) ?? 'message',
        channel: deriveChannel(str(row.type)),
        state: str(row.sent_text) ? 'sent' : 'draft',
        body: String(row.sent_text ?? row.draft_text ?? ''),
        sentAt: str(row.sent_at),
        createdAt: String(row.created_at ?? ''),
        model: str(row.model_used),
        sendDisposition: str(row.send_disposition),
        provenance: deriveMessageProvenance(row),
        flagged: feedback.length > 0,
        feedback,
        feedbackStatus: feedback[0]?.status ?? null,
        reviewed: feedback.some((f) => f.status !== 'OPEN'),
        hasResponse: respondedLeadIds.has(String(row.lead_id)),
        outcome: deriveBusinessOutcome(str(lead?.status)),
        href: `/leads/${row.lead_id}`,
      }
    })

    const usedProfileIds = new Set(messages.map((row) => str(row.sender_profile_id)).filter((v): v is string => Boolean(v)))
    const profiles = (profileRows.data ?? [])
      .filter((row) => usedProfileIds.has(String(row.id)))
      .map((row) => {
        const label = str(row.display_name) ?? str(row.full_name) ?? str(row.label) ?? `Profile ${String(row.id).slice(0, 8)}`
        const platform = str(row.platform)
        return { value: String(row.id), label: platform ? `${label} · ${platform}` : label }
      })
      .sort((a, b) => a.label.localeCompare(b.label))
    const channels = [...new Set(messages.map((row) => deriveChannel(str(row.type))))].map((channel) => ({
      value: channel,
      label: CHANNEL_LABELS[channel],
    }))

    return {
      filters,
      rows,
      intelligence,
      preferences: preferences.map((row) => ({
        id: row.id,
        category: row.category,
        categoryLabel: FEEDBACK_CATEGORY_LABELS[row.category] ?? row.category,
        preference: row.preference,
      })),
      options: {
        reps: (repRows.data ?? []).map((row) => ({ value: String(row.id), label: str(row.name) ?? 'Unknown rep' })),
        profiles,
        channels,
      },
      total: filtered.length,
      truncated: filtered.length > page.length,
      unavailable: false,
    }
  } catch (error) {
    console.error('loadQualityWorkspace failed:', error instanceof Error ? error.message : error)
    return emptyPayload(filters)
  }
}
