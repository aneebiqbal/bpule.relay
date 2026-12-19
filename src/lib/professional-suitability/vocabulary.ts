/**
 * Requirement vocabulary — the shared meaning layer between job capture and
 * professional suitability.
 *
 * Before this module the job side and the profile side used four different
 * skill lists, and generic words ("SaaS", "AI", "Git") were treated exactly
 * like professional capabilities. That produced requirements such as
 * "ai, saas, seo" for a growth-marketing post and matched a DevOps engineer on
 * them.
 *
 * Every term is classified before it becomes a requirement:
 *   capability        — a real, discriminating professional capability
 *   product_category  — what the client sells; never a capability
 *   generic_tool      — universally expected (Git); only counts in a technical role
 *   ambiguous         — needs surrounding context (AI/ML)
 *   noise             — business filler, dropped
 *
 * Pure: no database, no clock, no model call.
 */
import { normalizeSkill } from '@/lib/profile-intelligence/skill-normalization'
import type { RoleRequirement } from './roles'

export type TermKind = 'capability' | 'product_category' | 'generic_tool' | 'ambiguous' | 'noise'

export interface ClassifiedTerm {
  raw: string
  kind: TermKind
  /** Canonical capability name when kind === 'capability'. */
  capability?: string
}

/** Product/business categories that describe the client, not the hire. */
const PRODUCT_CATEGORY_TERMS = new Set([
  'saas', 'b2b', 'b2c', 'mvp', 'dashboard', 'web app', 'web application', 'mobile app',
  'mobile apps', 'mobile application', 'website', 'platform', 'marketplace', 'startup',
  'app', 'product', 'ecommerce platform', 'no-code', 'api', 'cloud', 'database', 'portal',
  'cms', 'erp', 'crm',
])

/** Universally expected tools. A requirement must earn them with role context. */
const GENERIC_TOOL_TERMS = new Set(['git', 'github', 'gitlab', 'agile', 'scrum', 'jira', 'slack', 'excel'])

/** Ambiguous alone; accepted only with qualifying context. */
const AMBIGUOUS_TERMS = new Set(['ai', 'ml', 'data', 'analytics', 'automation', 'security', 'testing', 'mobile', 'integration'])

const NOISE_TERMS = new Set([
  'business', 'communication', 'communications', 'management', 'experience', 'team', 'client',
  'clients', 'customer', 'customers', 'service', 'services', 'solution', 'solutions', 'company',
  'companies', 'requirements', 'responsibility', 'responsibilities', 'skills', 'skill', 'role',
  'position', 'job', 'work', 'working', 'strong', 'proven', 'solid', 'related', 'relevant',
  'ability', 'able', 'looking', 'help', 'needed', 'and', 'the', 'for', 'with', 'years',
])

const norm = (s: string) => s.toLowerCase().trim()

function canonicalCapability(raw: string): string {
  const normalized = normalizeSkill(raw)
  return normalized || raw.trim()
}

/**
 * Classify one candidate requirement term. `contextText` is the posting text
 * and `role` the detected specialization; both decide ambiguous terms.
 */
export function classifyTerm(raw: string, contextText = '', role?: RoleRequirement | null): ClassifiedTerm {
  const key = norm(raw)
  if (!key) return { raw, kind: 'noise' }
  const ctx = contextText.toLowerCase()

  if (PRODUCT_CATEGORY_TERMS.has(key)) return { raw, kind: 'product_category' }

  if (GENERIC_TOOL_TERMS.has(key)) {
    const technicalRole = !!role && role.domains.some((d) => ['web', 'backend', 'infrastructure', 'ai', 'data', 'mobile', 'qa'].includes(d))
      || !!role && !role.domains.includes('marketing')
    const qualified = /\b(?:version control|repository|repo|code review|branching)\b/.test(ctx)
    if (technicalRole || qualified) return { raw, kind: 'capability', capability: canonicalCapability(raw) }
    return { raw, kind: 'generic_tool' }
  }

  if (AMBIGUOUS_TERMS.has(key)) {
    if (key === 'ai' || key === 'ml') {
      const aiRole = role?.domains.includes('ai') || role?.key === 'ml_engineer'
      const qualified = /\b(?:llm|large language model|rag|retrieval|model training|fine-?tun|prompt|agent|machine learning|deep learning)\b/.test(ctx)
      if (aiRole || qualified) return { raw, kind: 'capability', capability: canonicalCapability(raw) }
      return { raw, kind: 'ambiguous' }
    }
    if (key === 'data' || key === 'analytics') {
      const dataRole = !!role && (role.domains.includes('data') || role.key === 'data_analyst' || role.key === 'growth_marketer' || role.key === 'seo_specialist')
      const qualified = /\b(?:ga4|google analytics|analytics|tracking|metrics|dashboard|reporting|funnel|conversion)\b/.test(ctx)
      if (dataRole || qualified) return { raw, kind: 'capability', capability: canonicalCapability(raw) }
      return { raw, kind: 'ambiguous' }
    }
    // Other ambiguous terms need their qualifier in the same context.
    const qualified = new RegExp(`\\b${key}[\\s-]+(?:engineering|developer|specialist|marketing|platform|integration|automation|analytics|testing)\\b|\\b(?:build|develop|design|integrat|automate|test|secure)[^\\n]{0,30}\\b${key}\\b`, 'i').test(ctx)
    if (qualified) return { raw, kind: 'capability', capability: canonicalCapability(raw) }
    return { raw, kind: 'ambiguous' }
  }

  if (NOISE_TERMS.has(key)) return { raw, kind: 'noise' }
  if (key.length < 2) return { raw, kind: 'noise' }

  return { raw, kind: 'capability', capability: canonicalCapability(raw) }
}

/** Normalize + dedupe a list of raw capability terms, preserving first-seen order. */
export function normalizeCapabilities(raw: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    const cap = canonicalCapability(item)
    const key = cap.toLowerCase()
    if (!key || key.length < 2 || seen.has(key)) continue
    seen.add(key)
    out.push(cap)
  }
  return out
}

/**
 * Split a raw requirement list into capabilities and the terms that must not
 * become mandatory requirements. Deterministic.
 */
export function splitRequirements(
  raw: string[],
  contextText = '',
  role?: RoleRequirement | null,
): { capabilities: string[]; productCategories: string[]; excluded: ClassifiedTerm[] } {
  const capabilities: string[] = []
  const productCategories: string[] = []
  const excluded: ClassifiedTerm[] = []
  for (const item of raw) {
    const term = classifyTerm(item, contextText, role)
    if (term.kind === 'capability' && term.capability) capabilities.push(term.capability)
    else if (term.kind === 'product_category') productCategories.push(norm(item))
    else excluded.push(term)
  }
  return { capabilities: normalizeCapabilities(capabilities), productCategories: [...new Set(productCategories)], excluded }
}
