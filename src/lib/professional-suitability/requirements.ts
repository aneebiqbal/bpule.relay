/**
 * Requirement extraction — turns a posting into one structured requirement.
 *
 * The classified shape separates what the client actually needs from the words
 * that merely surround it, so suitability is measured against professional
 * capabilities rather than product categories and generic tooling.
 *
 * Pure: no database, no clock, no model call.
 */
import type { RoleRequirement } from './roles'
import { detectRole } from './roles'
import { splitRequirements, classifyTerm } from './vocabulary'

export interface ProfessionalRequirement {
  /** Version bump invalidates any cached suitability derived from it. */
  version: 'professional_requirement_v1'
  specialization: RoleRequirement
  /** Capabilities the client explicitly requires. */
  mandatoryCapabilities: string[]
  /** Capabilities the client said are nice to have. */
  preferredCapabilities: string[]
  /** Client/business domains (never product categories such as "SaaS"). */
  domainKnowledge: string[]
  /** What the client is trying to achieve. */
  businessObjectives: string[]
  /** Budget, timeline, location, availability constraints. */
  commercialConstraints: string[]
  /** Explicit exclusions stated by the client. */
  exclusions: string[]
  /** Facts the source did not establish. */
  unknown: string[]
  /** Product/business categories mentioned by the client, never capabilities. */
  productCategories: string[]
  yearsExperience: number | null
  experienceLevel: 'entry' | 'intermediate' | 'expert' | null
}

const norm = (s: string) => s.toLowerCase().trim()

/** Client domains. Product categories ("SaaS", "marketplace") are excluded on purpose. */
const INDUSTRY_HINTS: Array<[string, RegExp]> = [
  ['healthcare', /\b(?:health|clinic|patient|medical|telehealth|hipaa)\b/i],
  ['fintech', /\b(?:fintech|payments?|banking|lending|trading)\b/i],
  ['ecommerce', /\b(?:e-?commerce|shopify|woocommerce|checkout|online\s+store)\b/i],
  ['logistics', /\b(?:logistics|fleet|delivery|shipping|freight)\b/i],
  ['education', /\b(?:edtech|course|learning\s+platform)\b/i],
  ['real estate', /\b(?:real\s+estate|property|listing)\b/i],
  ['legal', /\b(?:legal|law\s+firm|attorney)\b/i],
  ['manufacturing', /\b(?:manufactur|factory|production\s+line)\b/i],
  ['nonprofit', /\b(?:non-?profit|charity|foundation)\b/i],
]

export function detectClientDomains(text: string): string[] {
  return INDUSTRY_HINTS.filter(([, re]) => re.test(text)).map(([k]) => k)
}

const OBJECTIVE_RE = /([^\n.]{0,160}\b(?:we need|we want|we're looking|we are looking|looking to|aim to|goal is|help us|objective is|the goal|mission is|purpose is)\b[^\n.]{0,160})/gi
const CONSTRAINT_PATTERNS: Array<[RegExp, string]> = [
  [/\b(?:budget|rate|fixed\s+price)\s*(?:of|is|:)?\s*\$?[\d,]+/i, 'Budget stated'],
  [/\b(?:deadline|due|launch\s+by|ship\s+by|within\s+\d+\s+(?:days?|weeks?|months?))\b/i, 'Timeline stated'],
  [/\b(?:timezone|time\s+zone|overlap|available\s+(?:hours|during)|full[-\s]?time|part[-\s]?time)\b/i, 'Availability constraint'],
  [/\b(?:english|fluent|native\s+speaker|language\s+requirement)\b/i, 'Language requirement'],
  [/\b(?:must\s+be\s+(?:based|located)|location\s+restrict)/i, 'Location restriction'],
]
const EXCLUSION_RE = /([^\n.]{0,120}\b(?:no\s+agencies|no\s+freelancers|no\s+solo|not\s+open\s+to|won't\s+work\s+with|will\s+not\s+work\s+with|must\s+not|do\s+not\s+(?:contact|apply))\b[^\n.]{0,120})/gi

export interface RequirementInput {
  title?: string | null
  description?: string | null
  requiredSkills?: string[]
  preferredSkills?: string[]
  industries?: string[]
  yearsExperience?: number | null
  experienceLevel?: 'entry' | 'intermediate' | 'expert' | string | null
}

/**
 * Build the canonical requirement for a posting. This is the only path from a
 * job to suitability: capture normalizes skills through here, and every
 * ranking authority consumes the result.
 */
export function buildRequirement(input: RequirementInput): ProfessionalRequirement & {
  yearsExperience: number | null
  experienceLevel: 'entry' | 'intermediate' | 'expert' | null
} {
  const description = input.description ?? ''
  const title = input.title ?? ''
  const context = `${title}\n${description}`
  const specialization = detectRole(title, description)

  const mandatoryRaw = input.requiredSkills ?? []
  const preferredRaw = input.preferredSkills ?? []
  const mandatory = splitRequirements(mandatoryRaw, context, specialization)
  const preferred = splitRequirements(preferredRaw, context, specialization)

  const domainKnowledge = [...new Set([
    ...(input.industries ?? []),
    ...detectClientDomains(context),
  ].map(norm).filter(Boolean))]

  const objectives = [...context.matchAll(OBJECTIVE_RE)].map((m) => m[1].trim()).slice(0, 3)
  const commercialConstraints = CONSTRAINT_PATTERNS.filter(([re]) => re.test(context)).map(([, label]) => label)
  const exclusions = [...context.matchAll(EXCLUSION_RE)].map((m) => m[1].trim()).slice(0, 3)

  const level: 'entry' | 'intermediate' | 'expert' | null = input.experienceLevel
    ? (['entry', 'intermediate', 'expert'].includes(String(input.experienceLevel)) ? String(input.experienceLevel) as 'entry' | 'intermediate' | 'expert' : null)
    : input.yearsExperience != null
      ? (input.yearsExperience >= 5 ? 'expert' : input.yearsExperience >= 2 ? 'intermediate' : 'entry')
      : null

  const unknown: string[] = []
  if (!title) unknown.push('Job title was not established from the source.')
  if (!mandatory.capabilities.length && !preferred.capabilities.length) unknown.push('No required capabilities could be established from the source.')
  if (!commercialConstraints.length) unknown.push('Commercial constraints were not stated.')

  return {
    version: 'professional_requirement_v1',
    specialization,
    mandatoryCapabilities: mandatory.capabilities,
    preferredCapabilities: preferred.capabilities,
    domainKnowledge,
    businessObjectives: objectives,
    commercialConstraints,
    exclusions,
    unknown,
    productCategories: mandatory.productCategories,
    yearsExperience: input.yearsExperience ?? null,
    experienceLevel: level,
  }
}

/**
 * Channel-neutral builder for surfaces that never see an Upwork job row
 * (LinkedIn leads, referrals, direct apply). `roleHint` and `sourceText` let
 * ambiguous terms resolve the same way they would on the job side.
 */
export function buildRequirementFromCapabilities(input: {
  capabilities: string[]
  industries?: string[]
  roleHint?: string | null
  sourceText?: string | null
  yearsExperience?: number | null
  experienceLevel?: 'entry' | 'intermediate' | 'expert' | string | null
}): ProfessionalRequirement & {
  yearsExperience: number | null
  experienceLevel: 'entry' | 'intermediate' | 'expert' | null
} {
  const context = `${input.roleHint ?? ''}\n${input.sourceText ?? ''}`
  const specialization = detectRole(input.roleHint ?? null, input.sourceText ?? null)
  const split = splitRequirements(input.capabilities, context, specialization)
  const unknown: string[] = []
  if (!split.capabilities.length) unknown.push('No required capabilities could be established from the source.')

  return {
    version: 'professional_requirement_v1',
    specialization,
    mandatoryCapabilities: split.capabilities,
    preferredCapabilities: [],
    domainKnowledge: [...new Set([...(input.industries ?? []), ...detectClientDomains(context)].map(norm).filter(Boolean))],
    businessObjectives: [],
    commercialConstraints: [],
    exclusions: [],
    unknown,
    productCategories: split.productCategories,
    yearsExperience: input.yearsExperience ?? null,
    experienceLevel: input.experienceLevel != null
      ? (['entry', 'intermediate', 'expert'].includes(String(input.experienceLevel)) ? String(input.experienceLevel) : null) as 'entry' | 'intermediate' | 'expert' | null
      : null,
  }
}

export { classifyTerm }
