/**
 * Quality intelligence — derived only from recorded human review.
 *
 * There is deliberately no quality score. A message that has never been
 * reviewed is counted as unreviewed and offered as a bounded sample for a
 * human reviewer; it is never given an inferred grade. Automated provenance
 * (AI-generated / human-edited) is reported separately from human review
 * outcomes so the two are never conflated.
 */
import { FEEDBACK_CATEGORY_LABELS, isFeedbackCategory } from '@/lib/relay/feedback-categories'
import { deriveMessageProvenance, type MessageProvenance } from './provenance'

/** Bounded sample offered for expensive review. Never auto-evaluated. */
export const QUALITY_SAMPLE_LIMIT = 12
/** Trend window in weeks. */
export const QUALITY_TREND_WEEKS = 8

export type QualityFeedbackStatus = 'OPEN' | 'APPROVED' | 'DISMISSED'

export interface QualityFeedbackSignal {
  id: string
  message_id: string
  rep_id: string
  category: string | null
  status: QualityFeedbackStatus
  signal_type: 'HUMAN_PREFERENCE' | 'BUSINESS_OUTCOME'
  created_at: string
  reviewed_at: string | null
}

export interface QualityMessageFact {
  id: string
  lead_id: string
  rep_id: string | null
  type: string | null
  model_used: string | null
  send_disposition: string | null
  created_at: string
}

export interface QualityPreferenceFact {
  id: string
  category: string
  status: 'ACTIVE' | 'REVOKED'
  created_at?: string
}

export interface QualityIntelligenceInput {
  feedback: QualityFeedbackSignal[]
  messages: QualityMessageFact[]
  preferences: QualityPreferenceFact[]
  weeks?: number
  sampleSize?: number
  /** Deterministic clock for the trend window; defaults to now. */
  now?: string
}

export interface QualityCategoryCount {
  category: string
  label: string
  count: number
}

export interface QualityWeekPoint {
  week: string
  flagged: number
  reviewed: number
}

export interface QualityProvenanceSummary {
  aiGenerated: number
  humanEdited: number
  sentUnchanged: number
  rejected: number
  unrecorded: number
}

export interface QualitySampleItem {
  id: string
  leadId: string
  repId: string | null
  type: string | null
  createdAt: string
  provenance: MessageProvenance
}

export interface QualityIntelligence {
  flagsTotal: number
  openCount: number
  approvedCount: number
  dismissedCount: number
  reviewedCount: number
  /** Share of reviewed flags a manager approved. Null when nothing is reviewed. */
  confirmationRate: number | null
  categories: QualityCategoryCount[]
  weekly: QualityWeekPoint[]
  provenance: QualityProvenanceSummary
  activePreferences: number
  sample: QualitySampleItem[]
  sampleTruncated: boolean
}

function isoWeekKey(d: Date): string {
  const day = d.getUTCDay() || 7
  const thursday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  thursday.setUTCDate(thursday.getUTCDate() + 4 - day)
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1)
  const week = Math.ceil(((thursday.getTime() - yearStart) / 86400000 + 1) / 7)
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

function weekKey(iso: string): string {
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? isoWeekKey(new Date(ms)) : 'unknown'
}

function lastWeekKeys(nowMs: number, weeks: number): string[] {
  const now = new Date(nowMs)
  const day = now.getUTCDay() || 7
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  monday.setUTCDate(monday.getUTCDate() - day + 1)
  const keys: string[] = []
  for (let i = weeks - 1; i >= 0; i--) {
    const week = new Date(monday)
    week.setUTCDate(week.getUTCDate() - i * 7)
    keys.push(isoWeekKey(week))
  }
  return keys
}

export function deriveQualityIntelligence(input: QualityIntelligenceInput): QualityIntelligence {
  const weeks = Math.max(1, Math.min(26, input.weeks ?? QUALITY_TREND_WEEKS))
  const sampleSize = Math.max(1, Math.min(50, input.sampleSize ?? QUALITY_SAMPLE_LIMIT))
  const nowMs = Date.parse(input.now ?? '') || Date.now()

  const open = input.feedback.filter((f) => f.status === 'OPEN')
  const approved = input.feedback.filter((f) => f.status === 'APPROVED')
  const dismissed = input.feedback.filter((f) => f.status === 'DISMISSED')
  const reviewed = approved.length + dismissed.length

  const categoryCounts = new Map<string, number>()
  for (const row of input.feedback) {
    if (!row.category || !isFeedbackCategory(row.category)) continue
    categoryCounts.set(row.category, (categoryCounts.get(row.category) ?? 0) + 1)
  }
  const categories = [...categoryCounts.entries()]
    .map(([category, count]) => ({
      category,
      label: FEEDBACK_CATEGORY_LABELS[category as keyof typeof FEEDBACK_CATEGORY_LABELS] ?? category,
      count,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))

  const keys = lastWeekKeys(nowMs, weeks)
  const flaggedByWeek = new Map<string, number>()
  const reviewedByWeek = new Map<string, number>()
  for (const row of input.feedback) {
    const flaggedKey = weekKey(row.created_at)
    flaggedByWeek.set(flaggedKey, (flaggedByWeek.get(flaggedKey) ?? 0) + 1)
    if (row.reviewed_at) {
      const reviewedKey = weekKey(row.reviewed_at)
      reviewedByWeek.set(reviewedKey, (reviewedByWeek.get(reviewedKey) ?? 0) + 1)
    }
  }
  const weekly = keys.map((key) => ({
    week: key,
    flagged: flaggedByWeek.get(key) ?? 0,
    reviewed: reviewedByWeek.get(key) ?? 0,
  }))

  const provenance: QualityProvenanceSummary = {
    aiGenerated: 0,
    humanEdited: 0,
    sentUnchanged: 0,
    rejected: 0,
    unrecorded: 0,
  }
  for (const message of input.messages) {
    const p = deriveMessageProvenance(message)
    if (p.aiGenerated) provenance.aiGenerated += 1
    if (p.humanEdited) provenance.humanEdited += 1
    if (p.sentUnchanged) provenance.sentUnchanged += 1
    if (p.rejected) provenance.rejected += 1
    if (p.unrecorded) provenance.unrecorded += 1
  }

  const reviewedMessageIds = new Set(input.feedback.map((f) => f.message_id))
  const unreviewed = input.messages
    .filter((m) => !reviewedMessageIds.has(m.id))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
  const sample = unreviewed.slice(0, sampleSize).map((m) => ({
    id: m.id,
    leadId: m.lead_id,
    repId: m.rep_id,
    type: m.type,
    createdAt: m.created_at,
    provenance: deriveMessageProvenance(m),
  }))

  return {
    flagsTotal: input.feedback.length,
    openCount: open.length,
    approvedCount: approved.length,
    dismissedCount: dismissed.length,
    reviewedCount: reviewed,
    confirmationRate: reviewed > 0 ? Math.round((approved.length / reviewed) * 100) : null,
    categories,
    weekly,
    provenance,
    activePreferences: input.preferences.filter((p) => p.status === 'ACTIVE').length,
    sample,
    sampleTruncated: unreviewed.length > sample.length,
  }
}
