/**
 * Persona / audience alignment — pure, browser-safe.
 *
 * No numeric fit score is reported as a quality percentage. The check answers
 * one question a human reviewer can also answer: does this draft read like it
 * was written by this persona for this audience? It reports the reasons.
 */
import type { ApprovedFacts } from './evidence'

export const PROFESSION_KEYS = [
  'software-engineer',
  'founder',
  'hr',
  'recruiting',
  'marketing',
  'product',
  'design',
  'writer',
] as const

export type ProfessionKey = (typeof PROFESSION_KEYS)[number]

export interface PersonaProfile {
  key: ProfessionKey
  role: string
  seniority: string
  audience: string
  topicsToAvoid: string[]
  approvedFacts: ApprovedFacts
}

export interface PersonaAlignment {
  aligned: boolean
  /** Count of the persona's own subject-matter terms found in the text. */
  score: number
  reasons: string[]
}

const DOMAIN_TERMS: Record<ProfessionKey, readonly string[]> = {
  'software-engineer': [
    'deploy', 'deployment', 'pipeline', 'codebase', 'pull request', 'refactor',
    'latency', 'incident', 'on-call', 'migration', 'test coverage', 'schema',
    'api', 'repository', 'compile', 'runtime', 'service', 'bug', 'debug',
    'branch', 'ci', 'kubernetes', 'postgres', 'rollback', 'runbook', 'script',
    'baseline', 'mesh', 'cluster', 'node',
  ],
  founder: [
    'runway', 'raise', 'raising', 'seed', 'series a', 'pitch', 'investor',
    'revenue', 'churn', 'hiring', 'burn', 'traction', 'product-market fit',
    'board', 'cap table', 'customers', 'growth', 'bootstrapped', 'pre-seed',
    'term sheet', 'users', 'fit', 'weekly active',
  ],
  hr: [
    'onboarding', 'retention', 'attrition', 'policy', 'compliance', 'benefits',
    'employee', 'workplace', 'leave', 'performance review', 'engagement',
    'payroll', 'dei', 'grievance', 'manager training', 'promotion',
    'time-to-fill', 'handbook', 'exit interview', 'people ops',
  ],
  recruiting: [
    'candidate', 'sourcing', 'offer', 'interview loop', 'recruiter',
    'hiring manager', 'applicant', 'closing', 'outreach', 'response rate',
    'ats', 'requisition', 'offer acceptance', 'rounds', 'shortlist',
    'passive', 'hires', 'interview',
  ],
  marketing: [
    'campaign', 'funnel', 'cac', 'cost per acquisition', 'conversion',
    'brand', 'audience', 'seo', 'copy', 'ad spend', 'impressions',
    'click-through', 'positioning', 'newsletter', 'leads', 'cost per lead',
    'webinar', 'demo requests', 'registrations',
  ],
  product: [
    'roadmap', 'backlog', 'user research', 'discovery', 'okr',
    'prioritization', 'feature', 'stakeholder', 'north star', 'activation',
    'retention', 'sprint', 'spec', 'onboarding revamp', 'user interviews',
    'themes', 'first session',
  ],
  design: [
    'wireframe', 'prototype', 'figma', 'usability', 'typography', 'layout',
    'color', 'accessibility', 'design system', 'user flow', 'contrast',
    'spacing', 'components', 'checkout', 'helper text', 'empty-state',
    'type scale', 'button styles',
  ],
  writer: [
    'draft', 'edit', 'headline', 'newsletter', 'chapter', 'manuscript',
    'voice', 'tone', 'reader', 'publishing', 'byline', 'copy', 'deadline',
    'outline', 'revision', 'essay', 'roundup', 'open rate', 'subscribers',
    'turnaround',
  ],
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const COMPILED_TERMS = Object.fromEntries(
  PROFESSION_KEYS.map((key) => [
    key,
    DOMAIN_TERMS[key].map((term) => new RegExp(`\\b${escapeRegExp(term)}(?:s|es|ed|ing)?\\b`, 'i')),
  ]),
) as Record<ProfessionKey, RegExp[]>

/**
 * Alignment is a human-checkable call, not a score:
 * - the draft must carry at least one of the persona's own subject-matter terms;
 * - it must not carry more of another profession's terms than its own;
 * - it must not mention a topic the persona avoids.
 */
export function checkPersonaAlignment(text: string, profile: PersonaProfile): PersonaAlignment {
  const lower = text.toLowerCase()
  const reasons: string[] = []

  const avoided = profile.topicsToAvoid
    .map((topic) => topic.trim().toLowerCase())
    .filter(Boolean)
    .filter((topic) => lower.includes(topic))
  for (const topic of avoided) reasons.push(`Mentions a topic this persona avoids: "${topic}".`)

  const scores = {} as Record<ProfessionKey, number>
  for (const key of PROFESSION_KEYS) {
    scores[key] = COMPILED_TERMS[key].filter((pattern) => pattern.test(text)).length
  }
  const own = scores[profile.key]
  const [bestOtherKey, bestOther] = (
    Object.entries(scores) as Array<[ProfessionKey, number]>
  )
    .filter(([key]) => key !== profile.key)
    .sort((a, b) => b[1] - a[1])[0] ?? ['software-engineer', 0]

  if (own === 0) reasons.push(`No subject-matter signal for a ${profile.role}.`)
  if (bestOther > own) reasons.push(`Reads more like ${bestOtherKey} than ${profile.key}.`)

  return {
    aligned: own > 0 && bestOther <= own && avoided.length === 0,
    score: own,
    reasons,
  }
}
