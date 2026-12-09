/**
 * Approved Breakthrough Pulse company/product knowledge.
 *
 * This is the only source the relationship engine may use to describe us. It is
 * deliberately conservative: capabilities are things this repository actually
 * builds and ships. There are no revenue figures, customer counts, partnership
 * claims, or named-client success stories here — those must never be inferred
 * into a pitch.
 *
 * Edit this file to version the messaging; the shape is intentionally small so
 * a change is reviewable in one diff.
 */

export interface CompanyCapability {
  id: string
  label: string
  /** One sentence, present tense, verifiable from the codebase. */
  description: string
}

export interface ProductAsset {
  name: 'Relay' | 'Clipdesk'
  /** Who it is for, not what it claims to have achieved. */
  audience: string
  /** A capability that is true of this repository, not a roadmap item. */
  capability: string
  /** Roles that plausibly care — used only to rank a hypothesis, never as proof. */
  adjacentRoles: RegExp
}

/** Lifecycle of a user-managed company product. */
export type CompanyProductStatus = 'active' | 'beta' | 'retired' | 'internal'

/**
 * Structured, admin-managed product intelligence. This is the vocabulary the
 * communication layer may use in marketing mode: approvedClaims are the only
 * statements it may make about the product, prohibitedClaims are enforced by
 * the claim gate. Everything here must be operator-supplied; nothing is
 * inferred from PRODUCT_ASSETS or the codebase.
 */
export interface CompanyProductProfile {
  name: string
  description: string
  website: string | null
  status: CompanyProductStatus | null
  targetCustomerProfiles: string[]
  problemsSolved: string[]
  verifiedCapabilities: string[]
  useCases: string[]
  pricing: string | null
  supportingEvidence: string[]
  approvedClaims: string[]
  prohibitedClaims: string[]
  industries: string[]
  commercialObjectives: string[]
}

export const COMPANY_CAPABILITIES: readonly CompanyCapability[] = [
  {
    id: 'custom_software',
    label: 'Custom software development',
    description: 'We design and build web and mobile software products, including the products in this workspace.',
  },
  {
    id: 'product_operations',
    label: 'Product operations tooling',
    description: 'We build internal operating tools — Relay itself is our sales and work-management platform.',
  },
  {
    id: 'creator_tooling',
    label: 'Creator research and production tooling',
    description: 'We build Clipdesk, a creator-focused research and production platform.',
  },
] as const

export const PRODUCT_ASSETS: readonly ProductAsset[] = [
  {
    name: 'Relay',
    audience: 'Teams that need their sales and work operations in one place.',
    capability: 'Operational sales and work-management platform with research, workflow and AI-assisted drafting.',
    adjacentRoles: /sales|revenue|operations|founder|owner|manager|chief|head of/i,
  },
  {
    name: 'Clipdesk',
    audience: 'Creators and content teams who research and produce regularly.',
    capability: 'Creator-focused research and production platform.',
    adjacentRoles: /creator|content|writer|editor|marketing|social|brand|community|editorial/i,
  },
] as const

/** Version stamp so a draft can say which knowledge revision grounded it. */
export const COMPANY_KNOWLEDGE_VERSION = 'v7.3-2026-12-07'
