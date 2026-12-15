/**
 * Market demand intelligence from captured jobs.
 *
 * Every number here is a count of CAPTURED job requirements. It is never a
 * claimed Upwork search volume, and a suggestion is only made when the profile
 * has evidence for the capability it would add. No keyword stuffing.
 *
 * Pure: no database, no network.
 */
import type { UpworkJob } from '@/lib/domain/types'
import type { UpworkJobFacts } from '@/lib/upwork/facts'
import type { SenderProfile } from '@/lib/relay/sender-routing-engine'
import { detectRole } from './matching'

export interface DemandRow {
  day: string
  dimension: 'skill' | 'title' | 'industry' | 'role' | 'engagement' | 'experience'
  key: string
  count: number
}

export interface DemandSummary {
  windowDays: number
  jobsConsidered: number
  rows: DemandRow[]
  top: Record<string, Array<{ key: string; count: number }>>
}

const DAY = 86_400_000

export function dayKey(iso: string | Date): string {
  const ms = typeof iso === 'string' ? Date.parse(iso) : iso.getTime()
  if (!Number.isFinite(ms)) return 'unknown'
  return new Date(ms).toISOString().slice(0, 10)
}

export function aggregateDemand(
  jobs: UpworkJob[],
  factsByJob: Record<string, UpworkJobFacts>,
  now: Date = new Date(),
  windowDays = 30,
): DemandSummary {
  const cutoff = now.getTime() - windowDays * DAY
  const counts = new Map<string, DemandRow>()
  let considered = 0

  const bump = (day: string, dimension: DemandRow['dimension'], key: string) => {
    const k = `${day}|${dimension}|${key.toLowerCase()}`
    const existing = counts.get(k)
    if (existing) existing.count += 1
    else counts.set(k, { day, dimension, key, count: 1 })
  }

  for (const job of jobs) {
    const createdAt = Date.parse(job.createdAt)
    if (!Number.isFinite(createdAt) || createdAt < cutoff) continue
    considered += 1
    const day = dayKey(job.createdAt)
    const facts = factsByJob[job.id]

    const skills = facts?.skills?.length ? facts.skills : (job.requiredSkills ?? [])
    for (const skill of skills) bump(day, 'skill', skill)

    const role = detectRole(job.title, job.description)
    bump(day, 'role', role.key)
    if (job.title) bump(day, 'title', titleKeyword(job.title))

    for (const industry of jobIndustries(job, facts)) bump(day, 'industry', industry)
    if (job.engagementType) bump(day, 'engagement', job.engagementType)
    if (job.experienceLevel) bump(day, 'experience', job.experienceLevel)
  }

  const rows = [...counts.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
  const top: Record<string, Array<{ key: string; count: number }>> = {}
  for (const dimension of ['skill', 'role', 'industry', 'engagement', 'experience', 'title'] as const) {
    const merged = new Map<string, number>()
    for (const row of rows) if (row.dimension === dimension) merged.set(row.key, (merged.get(row.key) ?? 0) + row.count)
    top[dimension] = [...merged.entries()]
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12)
  }

  return { windowDays, jobsConsidered: considered, rows, top }
}

function titleKeyword(title: string): string {
  const words = title.toLowerCase().split(/[^a-z0-9.+#]+/).filter((w) => w.length > 2 && !['for', 'and', 'the', 'with', 'needed', 'hire', 'senior', 'developer', 'engineer'].includes(w))
  return words.slice(0, 2).join(' ') || title.toLowerCase()
}

const INDUSTRY_HINTS: Array<[string, RegExp]> = [
  ['healthcare', /\b(?:health|clinic|patient|medical|telehealth|hipaa)\b/i],
  ['fintech', /\b(?:fintech|payments?|banking|lending|trading)\b/i],
  ['ecommerce', /\b(?:e-?commerce|shopify|woocommerce|marketplace|checkout)\b/i],
  ['saas', /\bsaas\b/i],
  ['logistics', /\b(?:logistics|fleet|delivery|shipping|freight)\b/i],
  ['education', /\b(?:edtech|course|learning\s+platform)\b/i],
  ['real estate', /\b(?:real\s+estate|property|listing)\b/i],
]

function jobIndustries(job: UpworkJob, facts: UpworkJobFacts | undefined): string[] {
  const text = `${job.title ?? ''} ${job.description ?? ''} ${facts?.descriptionText ?? ''}`
  return INDUSTRY_HINTS.filter(([, re]) => re.test(text)).map(([k]) => k)
}

// ── Positioning suggestions ──────────────────────────────────────────────────

export interface PositioningSuggestion {
  title: string
  hypothesis: string
  demand: Array<{ key: string; count: number }>
  evidence: string[]
  missing: string[]
  approved: boolean
}

const norm = (s: string) => s.toLowerCase().trim()

/**
 * Suggest a truthful title variant. A capability is only proposed when the
 * profile's own skills or proof name it, and the suggestion carries the demand
 * evidence plus the explicit hypothesis label.
 */
export function suggestProfileTitles(
  profile: SenderProfile,
  demand: DemandSummary,
  limit = 3,
): PositioningSuggestion[] {
  const profileText = [
    profile.role ?? '',
    profile.skills.join(' '),
    profile.proof.map((p) => `${p.text} ${p.technologies?.join(' ')}`).join(' '),
  ].join(' ').toLowerCase()
  const current = profile.role ?? ''
  const suggestions: PositioningSuggestion[] = []

  const demandSkills = demand.top.skill.filter((row) => {
    const key = norm(row.key)
    if (!key) return false
    // Only recommend capabilities the profile already evidences.
    return profileText.includes(key) || [...profile.skills.map(norm)].some((s) => s.includes(key) || key.includes(s))
  })

  for (const row of demandSkills.slice(0, limit)) {
    const capability = row.key
    if (current.toLowerCase().includes(capability.toLowerCase())) continue
    const title = mergeTitle(current, capability)
    if (!title || title === current) continue
    suggestions.push({
      title,
      hypothesis: `Captured demand mentions "${capability}" ${row.count}× in the last ${demand.windowDays} days. This is observed job demand, not Upwork search volume.`,
      demand: [{ key: capability, count: row.count }],
      evidence: profile.proof.filter((p) => p.verified && `${p.text} ${p.technologies?.join(' ')}`.toLowerCase().includes(capability.toLowerCase())).map((p) => p.text),
      missing: [],
      approved: false,
    })
  }

  return suggestions.slice(0, limit)
}

function mergeTitle(current: string, capability: string): string {
  const base = current.trim() || 'Senior Software Engineer'
  const separator = base.includes('|') ? ' · ' : ' | '
  const addition = capability
    .replace(/\b\w/g, (c) => c.toUpperCase())
  if (base.toLowerCase().includes(addition.toLowerCase())) return base
  const candidate = `${base}${separator}${addition}`
  return candidate.slice(0, 90)
}
