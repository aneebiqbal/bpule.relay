import type { ContentPersona, ContentProfile, ContentResearchFinding } from '@/lib/domain/types'
import type { TrendCandidate } from '@/lib/trends/types'
import type { ScoutStore } from '@/lib/store/types'
import { startResearchRun, type ResearchFinding } from './run'

/**
 * Research capture for the Studio daily brief.
 *
 * The research executor is only useful if its findings reach the brief that the
 * rep actually works from. This module runs the executor for the persona's
 * profession, persists the verified findings in `content_research_findings`
 * (the canonical research table), and returns the persona's unused findings so
 * the daily-brief engine can ground ideas and posts in them.
 */

const RESEARCH_TIMEOUT_MS = 60_000

const PROFESSION_KEYWORDS: Array<[string, string[]]> = [
  ['software-engineer', ['engineer', 'developer', 'devops', 'sre', 'architect', 'programmer', 'software']],
  ['founder', ['founder', 'ceo', 'co-founder', 'entrepreneur', 'owner']],
  ['product', ['product manager', 'product management', 'pm']],
  ['design', ['designer', 'design', 'ux', 'ui']],
  ['marketing', ['marketing', 'growth', 'seo', 'demand gen']],
  ['writer', ['writer', 'content', 'journalist', 'editor', 'copywriter']],
  ['hr', ['hr', 'people ops', 'human resources', 'talent', 'people']],
  ['recruiting', ['recruiter', 'recruiting', 'talent acquisition', 'sourcing']],
]

export function resolvePersonaProfession(
  persona: ContentPersona,
  profile: ContentProfile | null,
): string | null {
  const role = `${profile?.role ?? ''} ${persona.personaRole ?? ''}`.toLowerCase()
  for (const [profession, keywords] of PROFESSION_KEYWORDS) {
    if (keywords.some((keyword) => role.includes(keyword))) return profession
  }
  return null
}

export function buildResearchQuery(
  trendCandidates: TrendCandidate[],
  persona: ContentPersona,
  profile: ContentProfile | null,
): string {
  const topTrend = trendCandidates[0]?.item.title?.trim()
  if (topTrend) return topTrend
  const territory = profile?.territories?.[0]?.trim()
  if (territory) return territory
  return persona.personaRole ?? profile?.role ?? ''
}

/** A prompt block that makes verified research part of the approved facts. */
export function researchFindingsBlock(findings: ContentResearchFinding[]): string {
  if (findings.length === 0) return ''
  const lines = findings
    .slice(0, 8)
    .map((finding) => `- ${finding.finding} (source: ${finding.sourceLabel}, ${finding.sourceUrl})`)
  return `\n\nVERIFIED RESEARCH (real sources; use these facts and cite the source, never invent beyond them):\n${lines.join('\n')}`
}

/**
 * Run research for the persona and persist new findings. Failures are
 * non-fatal: the daily brief still generates from trends and profile.
 */
export async function ensureResearchFindings(
  store: ScoutStore,
  persona: ContentPersona,
  profile: ContentProfile | null,
  trendCandidates: TrendCandidate[],
): Promise<ContentResearchFinding[]> {
  const profession = resolvePersonaProfession(persona, profile)
  const query = buildResearchQuery(trendCandidates, persona, profile).trim()
  if (!profession || !query) return []

  // Research is an enhancement to the brief, not a prerequisite: bound it so a
  // slow feed cannot push the daily-brief request past its own max duration.
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), RESEARCH_TIMEOUT_MS)
  try {
    const { run } = await startResearchRun({
      personaId: persona.id,
      organizationId: persona.organizationId,
      profession,
      query,
      signal: controller.signal,
    })
    if (run.status !== 'succeeded' || run.findings.length === 0) {
      return store.listResearchFindings(persona.id, { unusedOnly: true, limit: 20 })
    }

    const clusters = await store.listTopicClusters(persona.id).catch(() => [])
    const clusterId = clusters[0]?.id
    const existing = await store.listResearchFindings(persona.id, { limit: 200 }).catch(() => [])
    const seen = new Set(existing.map((finding) => finding.sourceUrl))

    if (clusterId) {
      for (const finding of run.findings) {
        const url = finding.sourceUrls[0]
        if (!url || seen.has(url)) continue
        try {
          await store.createResearchFinding({
            personaId: persona.id,
            topicClusterId: clusterId,
            finding: researchFindingText(finding),
            sourceLabel: finding.title,
            sourceUrl: url,
          })
          seen.add(url)
        } catch {
          // A duplicate or transient write must not fail the brief.
        }
      }
    }
  } catch {
    // Research is an enhancement; the brief must still generate.
  } finally {
    clearTimeout(timer)
  }

  return store.listResearchFindings(persona.id, { unusedOnly: true, limit: 20 }).catch(() => [])
}

function researchFindingText(finding: ResearchFinding): string {
  const quality = finding.evidenceQuality === 'high' ? 'High-confidence finding. ' : ''
  return `${quality}${finding.summary || finding.title}`.trim()
}
