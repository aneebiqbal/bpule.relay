import { NextRequest, NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import {
  deriveGenerationBlocks,
  type GenerationBlock,
  type GenerationPermission,
} from '@/lib/relay/draft-generation-state'

export const maxDuration = 30

/**
 * POST /api/leads/[id]/refresh-intelligence
 *
 * Controlled signal refresh — not a continuous stream.
 * Runs only when lead is high-value, stale, or force-refreshed.
 * Reuses existing V3 intelligence pipeline. No AI calls on the happy path.
 *
 * Cost gates:
 * - High-value leads (score >= 70): eligible
 * - Stale leads (no intelligence or >7 days old): eligible
 * - Force refresh (x-force-refresh header): always eligible
 * - Fresh intelligence (<3 days, not force): skipped
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: leadId } = await params

  // This route serves a browser request, so it must authenticate the signed-in
  // rep from the request session. A service-role client carries no user session
  // and `auth.getUser()` always returned null here, producing a false
  // "Not signed in" for an authenticated rep (QA RQA-016).
  let store: Awaited<ReturnType<typeof createScoutStore>>
  try {
    store = await createScoutStore()
  } catch {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  }

  const { data: lead } = await store.getSupabaseClient()
    .from('leads')
    .select('id, organization_id, company, contact_name, contact_title, raw_input, canonical_score, canonical_intelligence, created_at, scored_at, verdict, status, signal_evidence, tags, score_version')
    .eq('id', leadId)
    .eq('organization_id', store.organizationId)
    .single()

  if (!lead) return NextResponse.json({ error: 'Lead not found.' }, { status: 404 })

  const now = Date.now()
  // leads carries no last-modified column; staleness is measured from scored_at.
  const lastUpdated = lead.scored_at
    ? new Date(lead.scored_at).getTime()
    : new Date(lead.created_at).getTime()
  const daysSinceUpdate = (now - lastUpdated) / (1000 * 60 * 60 * 24)

  const { qualifyCanonicalScore: bandOf } = await import('@/lib/scoring/qualification')
  const isHighValue = lead.canonical_score != null && ['STRONG', 'WORTH_PURSUING'].includes(bandOf(lead.canonical_score).qualification)
  const isStale = daysSinceUpdate >= 7 || lead.canonical_intelligence == null
  const forceRefresh = req.headers.get('x-force-refresh') === 'true'

  if (!isHighValue && !isStale && !forceRefresh) {
    return NextResponse.json({
      refreshed: false,
      reason: 'Lead does not qualify for refresh',
      scoreChanged: false,
      actionable: false,
    })
  }

  const hasFreshIntelligence = lead.canonical_intelligence != null && daysSinceUpdate < 3
  if (hasFreshIntelligence && !forceRefresh) {
    return NextResponse.json({
      refreshed: false,
      reason: 'Intelligence is fresh (< 3 days)',
      scoreChanged: false,
      actionable: false,
    })
  }

  // Refresh intelligence using existing V3 pipeline
  try {
    const { produceV3Intelligence } = await import('@/lib/intelligence-v3/bridge')
    const { normalizeProspectPaste } = await import('@/lib/prospect/paste-normalize')
    const { qualifyCanonicalScore, verdictForQualification } = await import('@/lib/scoring/qualification')

    // Re-analysis runs on the ORIGINAL research, never on a stub built from
    // the company name and title — a stub has no evidence and would only
    // ever lower or invent a score.
    const existingIntel = lead.canonical_intelligence as Record<string, unknown> | null
    const storedRaw = typeof lead.raw_input === 'string' && lead.raw_input.trim()
      ? lead.raw_input
      : (((existingIntel?.rawSource as Record<string, unknown> | undefined)?.rawInput as string | undefined) ?? '')
    const rawText = normalizeProspectPaste(storedRaw)

    if (rawText.length < 80) {
      // Not a dead end: name the one action that unblocks it.
      return NextResponse.json({
        refreshed: false,
        reason: 'No stored research to re-analyze — paste the profile again to refresh',
        scoreChanged: false,
        actionable: true,
        action: 'Paste the profile again to refresh intelligence.',
      }, { status: 400 })
    }

    const result = await produceV3Intelligence(rawText, {
      forceReanalyze: true,
      trace: { leadId, organizationId: store.organizationId, repId: store.getCurrentRepId() },
    })

    if (result?.intelligence) {
      const newScore = result.intelligence.canonicalScore ?? lead.canonical_score
      const previousScore = lead.canonical_score ?? 0

      // Do not overwrite stronger prior intelligence with degraded source
      // If new score is significantly lower (>10pts), keep prior unless force-refresh
      const forceRefresh = req.headers.get('x-force-refresh') === 'true'
      const degraded = previousScore > 0 && newScore < (previousScore - 10)

      if (degraded && !forceRefresh) {
        return NextResponse.json({
          refreshed: false,
          reason: 'Refresh would degrade score — kept prior intelligence',
          previousScore,
          attemptedScore: newScore,
          scoreChanged: false,
        })
      }

      await store
        .getSupabaseClient()
        .from('leads')
        .update({
          canonical_score: newScore,
          canonical_intelligence: result.intelligence,
          score_breakdown: result.intelligence.scoreBreakdown ?? null,
          score_version: result.intelligence.scoreVersion ?? null,
          scored_at: new Date().toISOString(),
          verdict: verdictForQualification(qualifyCanonicalScore(newScore).qualification),
        })
        .eq('id', leadId)

      const scoreChanged = newScore !== previousScore

      const qualification = qualifyCanonicalScore(newScore).qualification
      const scoreVersion = result.intelligence.scoreVersion ?? null
      const outreach = (result.intelligence.outreachContext ?? null) as Record<string, unknown> | null
      const updatedRow = {
        canonical_score: newScore,
        score_version: scoreVersion,
        status: lead.status,
        signal_evidence: lead.signal_evidence,
        raw_input: lead.raw_input,
        tags: lead.tags,
        canonical_intelligence: result.intelligence as unknown as Record<string, unknown>,
      }

      return NextResponse.json({
        refreshed: true,
        scoreChanged,
        newScore,
        previousScore,
        scoreVersion,
        qualification,
        verdict: verdictForQualification(qualification),
        // The strategy the composer re-derives on reload; returned here so the
        // rescore action can report what changed without a second round trip.
        strategy: {
          qualification,
          verdict: verdictForQualification(qualification),
          messageGoal: outreach?.messageGoal ?? null,
          cta: outreach?.cta ?? null,
          whyNow: outreach?.whyNow ?? null,
          probableNeed: outreach?.probableNeed ?? null,
        },
        generationBlocks: generationBlocksForLead(updatedRow),
        v3Canonical: result.v3Canonical,
      })
    }

    return NextResponse.json({
      refreshed: false,
      reason: 'Intelligence pipeline returned no result',
      scoreChanged: false,
      actionable: true,
      action: 'Try again in a moment.',
    }, { status: 500 })
  } catch (err) {
    console.error('[refresh-intelligence] pipeline failed:', err instanceof Error ? err.message : 'unknown')
    return NextResponse.json({
      refreshed: false,
      reason: 'Intelligence refresh failed',
      scoreChanged: false,
      actionable: true,
      action: 'Try again in a moment.',
    }, { status: 500 })
  }
}

/**
 * Score/research blocks for the refreshed lead. Identity and permission are
 * deliberately not asserted here — the composer owns those from the full lead
 * row; this is the rescore route's report on the commercial score.
 */
function generationBlocksForLead(row: {
  canonical_score: number | null
  score_version: string | null
  status: string | null
  signal_evidence: string | null
  raw_input: string | null
  tags: string[] | null
  canonical_intelligence: Record<string, unknown> | null
}): GenerationBlock[] {
  const permission: GenerationPermission = row.status === 'no' || row.status === 'dead' ? 'blocked' : 'permitted'
  const completeness = (row.canonical_intelligence?.extractionCompleteness as { score?: unknown } | null | undefined)?.score
  return deriveGenerationBlocks({
    type: 'dm',
    canonicalScore: row.canonical_score ?? null,
    scoreVersion: row.score_version ?? null,
    researchCompleteness: typeof completeness === 'number' && Number.isFinite(completeness) ? completeness : null,
    hasMaterial: Boolean(row.signal_evidence?.trim() || row.raw_input?.trim() || (row.tags ?? []).length > 0),
    hasProfile: true,
    hasReplyContext: false,
    threadStatus: 'NO_THREAD',
    permission,
    permissionReason: permission === 'blocked' ? 'This lead is closed. Outreach is blocked.' : null,
    sendingRestricted: false,
    sendingReason: null,
    messageJob: null,
  })
}
