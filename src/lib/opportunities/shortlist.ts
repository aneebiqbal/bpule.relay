/**
 * Ranked daily opportunity shortlist — pure, deterministic ranking.
 *
 * The rank combines the four commercial signals that matter in order of
 * authority: buying intent, ICP fit, service fit, freshness, real source yield
 * and the value basis. Every input is stored data; nothing is inferred from a
 * model. Ties break on value, recency then id so two runs are byte-identical.
 */
import { classifyFreshness, type FreshnessOverall } from './dossier'
import { scoreIcp, type IcpProfile } from './icp'

/** Stored reasons a dossier may be refused before ranking. */
export const REJECTION_REASON_FULL_TIME_EMPLOYMENT = 'full_time_employment'

export interface RankableDossier {
  id: string
  status: string | null
  intent?: string | null
  intent_reasons?: string[] | null
  employment_signal?: boolean
  rejected_reason?: string | null
  converted_lead_id?: string | null
  service_fit?: { score?: number | null; reasons?: string[]; capabilities?: string[] } | null
  signals?: Array<{ topic?: string; polarity?: string }> | null
  evidence?: Array<{ text?: string; observedAt?: string }> | null
  freshness?: { overall?: string | null } | null
  potential_value?: string | null
  potential_value_basis?: string | null
  created_at?: string | null
  context?: Record<string, unknown> | null
}

export interface RankOptions {
  sourceHealth?: ReadonlyArray<{
    id: string
    name?: string
    conversion_rate?: number | null
    enabled?: boolean
    consecutive_failures?: number | null
  }> | null
  limit?: number
}

export interface RankedDossier<D extends RankableDossier = RankableDossier> {
  dossier: D
  score: number
  rank_reasons: string[]
  icp_score: number
  fit_ratio: number
  freshness: FreshnessOverall
  intent: string | null
  rejected_reason: string | null
  source_id: string | null
  source_name: string | null
  source_conversion_rate: number | null
}

const INTENT_WEIGHT: Record<string, number> = {
  purchasing_intent: 0.3,
  partner_channel: 0.22,
  strategic_hypothesis: 0.14,
  hiring: 0.08,
}

const FRESHNESS_WEIGHT: Record<FreshnessOverall, number> = {
  FRESH: 0.1,
  RECENT: 0.075,
  AGING: 0.035,
  STALE: 0,
}

const VALUE_BASIS_WEIGHT: Record<string, number> = {
  VERIFIED: 0.05,
  ESTIMATE: 0.03,
  UNKNOWN: 0.01,
}

function asNumber(value: unknown): number | null {
  const parsed = typeof value === 'string' ? Number(value) : value
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000
}

/**
 * Deterministic rejection reason: an explicit human reject wins; otherwise the
 * classifier's hiring verdict plus an employment signal flags the row. Keyword
 * noise inside a job ad (a "vendor search" duty) is not treated as demand —
 * that is exactly what the classifier's board override decides.
 */
export function deriveRejectionReason(
  dossier: Pick<RankableDossier, 'rejected_reason' | 'intent' | 'employment_signal'> | null | undefined,
): string | null {
  if (!dossier) return null
  if (dossier.rejected_reason) return dossier.rejected_reason
  if (dossier.intent !== 'hiring') return null
  if (!dossier.employment_signal) return null
  return REJECTION_REASON_FULL_TIME_EMPLOYMENT
}

export function sourceIdOf(dossier: RankableDossier): string | null {
  const discovery = (dossier.context?.discovery ?? null) as Record<string, unknown> | null
  const value = discovery?.sourceId
  return typeof value === 'string' && value ? value : null
}

function fitRatio(dossier: RankableDossier, profile: IcpProfile): number {
  const stored = asNumber(dossier.service_fit?.score)
  if (stored != null) return clamp01(Math.max(0, stored) / 100)
  const capabilities = [
    ...(dossier.service_fit?.capabilities ?? []),
    ...(dossier.service_fit?.reasons ?? []),
  ].join(' ').toLowerCase()
  const terms = [
    ...((profile.must_have?.capabilities ?? []) as string[]),
    ...((profile.must_have?.keywords ?? []) as string[]),
  ]
  if (terms.length === 0) return 0.5
  const hits = terms.filter((term) => capabilities.includes(String(term).toLowerCase())).length
  return clamp01(hits / terms.length)
}

/**
 * Rank dossiers for today's shortlist. Excludes converted/archived rows, rows
 * with a stored or derived rejection reason, and rows below the ICP floor.
 */
export function rankDossiers<D extends RankableDossier>(
  dossiers: readonly D[],
  icp: Pick<IcpProfile, 'must_have' | 'nice_to_have' | 'negative' | 'min_score'>,
  now: Date = new Date(),
  options: RankOptions = {},
): RankedDossier<D>[] {
  const healthById = new Map((options.sourceHealth ?? []).map((row) => [row.id, row]))

  const ranked: RankedDossier<D>[] = []
  for (const dossier of dossiers) {
    if (dossier.status === 'CONVERTED' || dossier.status === 'ARCHIVED') continue

    const rejectedReason = deriveRejectionReason(dossier)
    if (rejectedReason) continue

    const icpScore = scoreIcp(dossier, icp)
    // `min_score` is stored as a percent; scoreIcp() returns 0..1.
    const icpPercent = Math.round(icpScore * 100)
    if (icpPercent < Number(icp.min_score ?? 0)) continue

    const freshness = classifyFreshness(dossier.evidence ?? [], now)
    // A stale dossier is never today's opportunity; it stays on the board for review.
    if (freshness.overall === 'STALE') continue
    const intent = dossier.intent ?? 'strategic_hypothesis'
    const fit = fitRatio(dossier, icp as IcpProfile)
    const sourceId = sourceIdOf(dossier)
    const source = sourceId ? (healthById.get(sourceId) ?? null) : null
    const conversionRate = source?.conversion_rate ?? null
    // A disabled or repeatedly failing source is weak evidence even when its
    // historical yield was good.
    const sourceReliability =
      source && (source.enabled === false || (source.consecutive_failures ?? 0) >= 10) ? 0.5 : 1

    const amount = asNumber(dossier.potential_value)
    const basis = dossier.potential_value_basis ?? 'UNKNOWN'
    const score = round4(
      (INTENT_WEIGHT[intent] ?? 0.1) +
        0.3 * icpScore +
        0.15 * fit +
        (FRESHNESS_WEIGHT[freshness.overall] ?? 0) +
        0.08 * (conversionRate ?? 0) * sourceReliability +
        (VALUE_BASIS_WEIGHT[basis] ?? 0.01),
    )

    const reasons = [
      `intent ${intent}`,
      `icp fit ${icpScore.toFixed(2)}`,
      `service fit ${(fit * 100).toFixed(0)}%`,
      `freshness ${freshness.overall.toLowerCase()}`,
      source
        ? `source ${source.name ?? source.id}${conversionRate == null ? ' (no conversions)' : ` ${(conversionRate * 100).toFixed(1)}% yield`}${sourceReliability < 1 ? ' · unreliable source' : ''}`
        : null,
      amount != null ? `${basis.toLowerCase()} value ${amount}` : null,
    ].filter((reason): reason is string => Boolean(reason))

    ranked.push({
      dossier,
      score,
      rank_reasons: reasons,
      icp_score: icpScore,
      fit_ratio: round4(fit),
      freshness: freshness.overall,
      intent,
      rejected_reason: null,
      source_id: sourceId,
      source_name: source?.name ?? null,
      source_conversion_rate: conversionRate,
    })
  }

  const value = (dossier: D): number => asNumber(dossier.potential_value) ?? -1
  const createdAt = (dossier: D): number => Date.parse(dossier.created_at ?? '') || 0
  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      value(b.dossier) - value(a.dossier) ||
      createdAt(b.dossier) - createdAt(a.dossier) ||
      a.dossier.id.localeCompare(b.dossier.id),
  )

  const limit = options.limit
  return typeof limit === 'number' && limit > 0 ? ranked.slice(0, limit) : ranked
}
