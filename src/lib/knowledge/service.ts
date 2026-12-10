/**
 * Canonical company knowledge service.
 *
 * Approved, versioned, tenant-isolated company knowledge. The relationship
 * engine may only describe an organization using published, unexpired entries
 * returned by `getKnowledgeVersionBlock()`; drafts and archived versions are
 * working state. Every method scopes by `organizationId`, so a cross-tenant id
 * simply resolves to "not found".
 *
 * Deterministic, no AI. The version stamp is a content hash so a draft can say
 * exactly which approved revision grounded it.
 */
import { createHash } from 'node:crypto'
import type { DbClient } from '@/lib/db/types'
import {
  COMPANY_CAPABILITIES,
  PRODUCT_ASSETS,
  type CompanyProductProfile,
} from '@/lib/sales/company-knowledge'
import { isMarketableProduct } from '@/lib/relay/product-marketing'

export const KNOWLEDGE_CATEGORIES = [
  'identity',
  'positioning',
  'ideal_customer',
  'service',
  'pricing',
  'capability',
  'portfolio',
  'case_study',
  'achievement',
  'product',
  'team',
  'playbook',
  'policy',
  'claim',
] as const

export type KnowledgeCategory = (typeof KNOWLEDGE_CATEGORIES)[number]
export type KnowledgeStatus = 'draft' | 'published' | 'archived'

const ENTRIES_TABLE = 'company_knowledge_entries'
const REVISIONS_TABLE = 'company_knowledge_revisions'

export interface CompanyKnowledgeEntry {
  id: string
  organizationId: string
  key: string
  category: KnowledgeCategory
  title: string
  body: string
  source: string | null
  status: KnowledgeStatus
  supersedesId: string | null
  version: number
  approvedBy: string | null
  approvedAt: string | null
  expiresAt: string | null
  createdBy: string | null
  createdAt: string
  updatedAt: string
  /** Structured product payload; null for every non-product category. */
  product: CompanyProductProfile | null
}

export interface CompanyKnowledgeRevision {
  id: string
  entryId: string
  organizationId: string
  version: number
  title: string
  body: string
  source: string | null
  product: CompanyProductProfile | null
  changeNote: string | null
  changedBy: string | null
  createdAt: string
}

/** A product as the communication layer may consume it. */
export interface PublishedProduct {
  id: string
  key: string
  name: string
  title: string
  description: string
  website: string | null
  status: string | null
  version: number
  approvedBy: string | null
  approvedAt: string | null
  approvedClaims: string[]
  prohibitedClaims: string[]
  profile: CompanyProductProfile
}

export interface KnowledgeUpsertInput {
  orgId: string
  actorRepId: string
  key?: string
  category: KnowledgeCategory
  title: string
  body: string
  source?: string | null
  expiresAt?: string | null
  product?: CompanyProductProfile | null
}

export interface KnowledgeRevisePatch {
  category?: KnowledgeCategory
  title?: string
  body?: string
  source?: string | null
  expiresAt?: string | null
  product?: CompanyProductProfile | null
}

export interface KnowledgeVersionBlockEntry {
  key: string
  category: KnowledgeCategory
  title: string
  body: string
  source: string | null
}

export interface KnowledgeVersionBlock {
  version: string
  generatedAt: string
  entries: KnowledgeVersionBlockEntry[]
  /** Keys with more than one published, unexpired version: the older is replaced. */
  supersededKeys: string[]
}

/** Thrown when an id belongs to another tenant or does not exist. */
export class KnowledgeEntryNotFound extends Error {
  constructor() {
    super('KNOWLEDGE_ENTRY_NOT_FOUND')
    this.name = 'KnowledgeEntryNotFound'
  }
}

/** Thrown when an archived entry would be promoted again; archive is terminal. */
export class KnowledgeEntryArchived extends Error {
  constructor() {
    super('KNOWLEDGE_ENTRY_ARCHIVED')
    this.name = 'KnowledgeEntryArchived'
  }
}

export function isKnowledgeCategory(value: unknown): value is KnowledgeCategory {
  return typeof value === 'string' && (KNOWLEDGE_CATEGORIES as readonly string[]).includes(value)
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function nullableText(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const trimmed = String(value).trim()
  return trimmed.length > 0 ? trimmed : null
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return slug || 'entry'
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())
}

/**
 * Coerce an untrusted product payload into the canonical profile shape. Arrays
 * become trimmed strings, scalars become text or null; name and description
 * stay required so a product is never registered half-formed.
 */
export function normalizeProductProfile(value: unknown): CompanyProductProfile {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const profile: CompanyProductProfile = {
    name: text(raw.name),
    description: text(raw.description),
    website: nullableText(raw.website),
    status: nullableText(raw.status) as CompanyProductProfile['status'],
    targetCustomerProfiles: stringList(raw.targetCustomerProfiles),
    problemsSolved: stringList(raw.problemsSolved),
    verifiedCapabilities: stringList(raw.verifiedCapabilities),
    useCases: stringList(raw.useCases),
    pricing: nullableText(raw.pricing),
    supportingEvidence: stringList(raw.supportingEvidence),
    approvedClaims: stringList(raw.approvedClaims),
    prohibitedClaims: stringList(raw.prohibitedClaims),
    industries: stringList(raw.industries),
    commercialObjectives: stringList(raw.commercialObjectives),
  }
  if (!profile.name) throw new Error('INVALID_PRODUCT_NAME')
  if (!profile.description) throw new Error('INVALID_PRODUCT_DESCRIPTION')
  return profile
}

function mapProduct(value: unknown): CompanyProductProfile | null {
  if (!value || typeof value !== 'object') return null
  return normalizeProductProfile(value)
}

function mapEntry(row: Record<string, unknown>): CompanyKnowledgeEntry {
  return {
    id: row.id as string,
    organizationId: row.organization_id as string,
    key: row.key as string,
    category: row.category as KnowledgeCategory,
    title: row.title as string,
    body: row.body as string,
    source: nullableText(row.source),
    status: row.status as KnowledgeStatus,
    supersedesId: (row.supersedes_id as string | null) ?? null,
    version: (row.version as number) ?? 1,
    approvedBy: (row.approved_by as string | null) ?? null,
    approvedAt: (row.approved_at as string | null) ?? null,
    expiresAt: (row.expires_at as string | null) ?? null,
    createdBy: (row.created_by as string | null) ?? null,
    createdAt: (row.created_at as string | null) ?? '',
    updatedAt: (row.updated_at as string | null) ?? '',
    product: mapProduct(row.product),
  }
}

function mapRevision(row: Record<string, unknown>): CompanyKnowledgeRevision {
  return {
    id: row.id as string,
    entryId: row.entry_id as string,
    organizationId: row.organization_id as string,
    version: (row.version as number) ?? 1,
    title: row.title as string,
    body: row.body as string,
    source: nullableText(row.source),
    product: mapProduct(row.product),
    changeNote: nullableText(row.change_note),
    changedBy: (row.changed_by as string | null) ?? null,
    createdAt: (row.created_at as string | null) ?? '',
  }
}

async function latestVersion(
  client: DbClient,
  orgId: string,
  key: string,
): Promise<CompanyKnowledgeEntry | null> {
  const { data, error } = await client
    .from(ENTRIES_TABLE)
    .select('*')
    .eq('organization_id', orgId)
    .eq('key', key)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data ? mapEntry(data as Record<string, unknown>) : null
}

export async function listKnowledge(
  client: DbClient,
  orgId: string,
): Promise<CompanyKnowledgeEntry[]> {
  const { data, error } = await client
    .from(ENTRIES_TABLE)
    .select('*')
    .eq('organization_id', orgId)
    .order('key', { ascending: true })
    .order('version', { ascending: false })
    .limit(5000)
  if (error) throw error
  return ((data ?? []) as Array<Record<string, unknown>>).map(mapEntry)
}

export async function listPublished(
  client: DbClient,
  orgId: string,
): Promise<CompanyKnowledgeEntry[]> {
  const { data, error } = await client
    .from(ENTRIES_TABLE)
    .select('*')
    .eq('organization_id', orgId)
    .eq('status', 'published')
    .order('key', { ascending: true })
    .order('version', { ascending: false })
    .limit(5000)
  if (error) throw error
  return ((data ?? []) as Array<Record<string, unknown>>).map(mapEntry)
}

export async function getEntry(
  client: DbClient,
  orgId: string,
  entryId: string,
): Promise<CompanyKnowledgeEntry> {
  const { data, error } = await client
    .from(ENTRIES_TABLE)
    .select('*')
    .eq('id', entryId)
    .eq('organization_id', orgId)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new KnowledgeEntryNotFound()
  return mapEntry(data as Record<string, unknown>)
}

export async function listRevisions(
  client: DbClient,
  orgId: string,
): Promise<CompanyKnowledgeRevision[]> {
  const { data, error } = await client
    .from(REVISIONS_TABLE)
    .select('*')
    .eq('organization_id', orgId)
    .order('created_at', { ascending: false })
    .limit(2000)
  if (error) throw error
  return ((data ?? []) as Array<Record<string, unknown>>).map(mapRevision)
}

async function insertRevision(
  client: DbClient,
  entry: CompanyKnowledgeEntry,
  changeNote: string,
  actorRepId: string,
): Promise<void> {
  const { error } = await client.from(REVISIONS_TABLE).insert({
    entry_id: entry.id,
    organization_id: entry.organizationId,
    version: entry.version,
    title: entry.title,
    body: entry.body,
    source: entry.source,
    product: entry.product,
    change_note: changeNote,
    changed_by: actorRepId,
  })
  if (error) throw error
}

async function resolveKey(
  client: DbClient,
  orgId: string,
  explicit: string | undefined,
  title: string,
): Promise<string> {
  // An explicit key always means "this entry", so an existing key becomes a
  // new version rather than a suffixed duplicate.
  const given = text(explicit)
  if (given) return given
  const base = slugify(title)
  const { data, error } = await client
    .from(ENTRIES_TABLE)
    .select('key')
    .eq('organization_id', orgId)
    .limit(5000)
  if (error) throw error
  const taken = new Set(((data ?? []) as Array<{ key: string }>).map((row) => row.key))
  let candidate = base
  let suffix = 2
  while (taken.has(candidate)) {
    candidate = `${base}-${suffix++}`
  }
  return candidate
}

function validateUpsert(input: KnowledgeUpsertInput): { category: KnowledgeCategory; title: string; body: string } {
  if (!isKnowledgeCategory(input.category)) throw new Error('INVALID_CATEGORY')
  const title = text(input.title)
  const body = text(input.body)
  if (!title) throw new Error('INVALID_TITLE')
  if (!body) throw new Error('INVALID_BODY')
  return { category: input.category, title, body }
}

/**
 * Create the first version of an entry, or a new draft version when the key
 * already exists. An edit never changes published history: it adds a version
 * that must be published again.
 */
export async function upsertEntry(
  client: DbClient,
  input: KnowledgeUpsertInput,
): Promise<CompanyKnowledgeEntry> {
  const { category, title, body } = validateUpsert(input)
  const key = await resolveKey(client, input.orgId, input.key, title)
  const existing = await latestVersion(client, input.orgId, key)
  const now = new Date().toISOString()

  const payload: Record<string, unknown> = {
    organization_id: input.orgId,
    key,
    category,
    title,
    body,
    source: nullableText(input.source),
    status: 'draft',
    supersedes_id: existing?.id ?? null,
    version: existing ? existing.version + 1 : 1,
    product: input.product ?? null,
    approved_by: null,
    approved_at: null,
    expires_at: input.expiresAt !== undefined ? input.expiresAt : (existing?.expiresAt ?? null),
    created_by: input.actorRepId,
    created_at: now,
    updated_at: now,
  }
  // The Knowledge UI's Product category sends only title/body. Derive the
  // canonical profile here so such an entry is actually marketable instead of
  // being stored as a dead entry that projectPublishedProducts skips.
  if (category === 'product' && input.product == null) {
    payload.product = normalizeProductProfile({ name: title, description: body })
  }

  const { data, error } = await client
    .from(ENTRIES_TABLE)
    .insert(payload)
    .select('*')
    .single()
  if (error) throw error
  const entry = mapEntry(data as Record<string, unknown>)
  await insertRevision(client, entry, existing ? 'updated' : 'created', input.actorRepId)
  return entry
}

/** Publish an entry. Approval metadata is set here, never at creation. */
export async function publishEntry(
  client: DbClient,
  orgId: string,
  entryId: string,
  actorRepId: string,
): Promise<CompanyKnowledgeEntry> {
  const existing = await getEntry(client, orgId, entryId)
  // Archive is terminal: a retired/archived product must be revised into a new
  // version, never re-promoted in place. This is the one guard that keeps an
  // archived product out of marketing selection.
  if (existing.status === 'archived') throw new KnowledgeEntryArchived()
  const now = new Date().toISOString()
  const { data, error } = await client
    .from(ENTRIES_TABLE)
    .update({
      status: 'published',
      approved_by: actorRepId,
      approved_at: now,
      updated_at: now,
    })
    .eq('id', entryId)
    .eq('organization_id', orgId)
    .select('*')
    .single()
  if (error) throw error
  return mapEntry(data as Record<string, unknown>)
}

/**
 * Edit an existing entry as a NEW draft version linked through supersedes_id.
 * The prior version keeps its own approval; the revision carries a note.
 */
export async function reviseEntry(
  client: DbClient,
  orgId: string,
  entryId: string,
  patch: KnowledgeRevisePatch,
  actorRepId: string,
  note?: string | null,
): Promise<CompanyKnowledgeEntry> {
  const existing = await getEntry(client, orgId, entryId)
  if (patch.category !== undefined && !isKnowledgeCategory(patch.category)) {
    throw new Error('INVALID_CATEGORY')
  }
  const product = patch.product !== undefined ? normalizeProductProfile(patch.product) : existing.product
  let title = patch.title !== undefined ? text(patch.title) : existing.title
  let body = patch.body !== undefined ? text(patch.body) : existing.body
  // A product payload is the source of truth for its title/body projection.
  if (product) {
    title = product.name
    body = product.description
  }
  if (!title) throw new Error('INVALID_TITLE')
  if (!body) throw new Error('INVALID_BODY')

  const now = new Date().toISOString()
  const payload: Record<string, unknown> = {
    organization_id: orgId,
    key: existing.key,
    category: patch.category ?? existing.category,
    title,
    body,
    source: patch.source !== undefined ? nullableText(patch.source) : existing.source,
    status: 'draft',
    product,
    supersedes_id: existing.id,
    version: existing.version + 1,
    approved_by: null,
    approved_at: null,
    expires_at: patch.expiresAt !== undefined ? patch.expiresAt : existing.expiresAt,
    created_by: actorRepId,
    created_at: now,
    updated_at: now,
  }

  const { data, error } = await client
    .from(ENTRIES_TABLE)
    .insert(payload)
    .select('*')
    .single()
  if (error) throw error
  const entry = mapEntry(data as Record<string, unknown>)
  await insertRevision(client, entry, nullableText(note) ?? 'revision', actorRepId)
  return entry
}

export async function archiveEntry(
  client: DbClient,
  orgId: string,
  entryId: string,
): Promise<CompanyKnowledgeEntry> {
  await getEntry(client, orgId, entryId)
  const { data, error } = await client
    .from(ENTRIES_TABLE)
    .update({ status: 'archived', updated_at: new Date().toISOString() })
    .eq('id', entryId)
    .eq('organization_id', orgId)
    .select('*')
    .single()
  if (error) throw error
  return mapEntry(data as Record<string, unknown>)
}

export interface ProductRegisterInput {
  orgId: string
  actorRepId: string
  /** Untrusted payload; normalized to the canonical product shape. */
  profile: unknown
  key?: string
  expiresAt?: string | null
}

/**
 * Register a product as a draft v1 knowledge entry. Reusing an explicit key
 * creates a new draft version of that product instead of a duplicate.
 */
export async function registerProduct(
  client: DbClient,
  input: ProductRegisterInput,
): Promise<CompanyKnowledgeEntry> {
  const profile = normalizeProductProfile(input.profile)
  const givenKey = text(input.key)
  return upsertEntry(client, {
    orgId: input.orgId,
    actorRepId: input.actorRepId,
    key: givenKey || `product:${slugify(profile.name)}`,
    category: 'product',
    title: profile.name,
    body: profile.description,
    source: 'product:admin',
    expiresAt: input.expiresAt,
    product: profile,
  })
}

export interface ProductEditInput {
  profile?: unknown
  note?: string | null
  expiresAt?: string | null
}

/**
 * Edit a product as a NEW draft version. The supplied profile fields merge onto
 * the existing one, so a partial edit cannot silently wipe arrays. Published
 * history is never touched.
 */
export async function editProduct(
  client: DbClient,
  orgId: string,
  entryId: string,
  patch: ProductEditInput,
  actorRepId: string,
): Promise<CompanyKnowledgeEntry> {
  const existing = await getEntry(client, orgId, entryId)
  const revisePatch: KnowledgeRevisePatch = { expiresAt: patch.expiresAt }
  if (patch.profile !== undefined) {
    const raw = (patch.profile && typeof patch.profile === 'object' ? patch.profile : {}) as Record<string, unknown>
    revisePatch.product = normalizeProductProfile({ ...(existing.product ?? {}), ...raw })
  }
  return reviseEntry(client, orgId, entryId, revisePatch, actorRepId, patch.note)
}

/** Delete every version of an entry key; revisions cascade with each row. */
export async function deleteEntry(client: DbClient, orgId: string, entryId: string): Promise<void> {
  const existing = await getEntry(client, orgId, entryId)
  const { error } = await client
    .from(ENTRIES_TABLE)
    .delete()
    .eq('organization_id', orgId)
    .eq('key', existing.key)
  if (error) throw error
}

export async function searchKnowledge(
  client: DbClient,
  orgId: string,
  query: string,
): Promise<CompanyKnowledgeEntry[]> {
  const needle = text(query).toLowerCase()
  const rows = await listKnowledge(client, orgId)
  if (!needle) return rows
  return rows.filter((entry) =>
    [entry.key, entry.title, entry.body, entry.source ?? ''].some((field) =>
      field.toLowerCase().includes(needle),
    ),
  )
}

interface VersionRow {
  key: string
  category: KnowledgeCategory
  title: string
  body: string
  source?: string | null
  status: KnowledgeStatus
  expires_at?: string | null
  version: number
}

/**
 * Pure projection for the downstream prompt block. Only published, unexpired
 * entries count; the highest version wins per key; the version stamp hashes the
 * exact content so any edit changes it.
 */
export function projectKnowledgeVersionBlock(
  rows: readonly VersionRow[],
  now: Date = new Date(),
): KnowledgeVersionBlock {
  const cutoff = now.getTime()
  const byKey = new Map<string, VersionRow>()
  const eligibleVersions = new Map<string, number>()
  for (const row of rows) {
    if (row.status !== 'published') continue
    if (row.expires_at && Date.parse(row.expires_at) <= cutoff) continue
    eligibleVersions.set(row.key, (eligibleVersions.get(row.key) ?? 0) + 1)
    const current = byKey.get(row.key)
    if (!current || row.version > current.version) byKey.set(row.key, row)
  }
  const supersededKeys = [...eligibleVersions.entries()]
    .filter(([, count]) => count > 1)
    .map(([key]) => key)
    .sort()

  const selected = [...byKey.values()]
    .sort((a, b) => a.key.localeCompare(b.key) || b.version - a.version)
    .map((row) => ({
      key: row.key,
      category: row.category,
      title: row.title,
      body: row.body,
      source: row.source ?? null,
    }))

  const digest = createHash('sha256')
    .update(
      selected
        .map((entry) =>
          [entry.key, entry.category, entry.title, entry.body, entry.source ?? ''].join('\u0001'),
        )
        .join('\n'),
    )
    .digest('hex')
    .slice(0, 16)

  return { version: `kv-${digest}`, generatedAt: now.toISOString(), entries: selected, supersededKeys }
}

export async function getKnowledgeVersionBlock(
  client: DbClient,
  orgId: string,
): Promise<KnowledgeVersionBlock> {
  const { data, error } = await client
    .from(ENTRIES_TABLE)
    .select('key, category, title, body, source, status, expires_at, version')
    .eq('organization_id', orgId)
    .eq('status', 'published')
    .limit(5000)
  if (error) throw error
  return projectKnowledgeVersionBlock((data ?? []) as VersionRow[], new Date())
}

/**
 * Pure projection of the product read the communication layer consumes. Same
 * rules as the knowledge block: published, unexpired, latest version per key.
 * approvedClaims/prohibitedClaims travel with each product so marketing mode
 * can use one and the gate can enforce the other.
 */
export function projectPublishedProducts(
  rows: readonly CompanyKnowledgeEntry[],
  now: Date = new Date(),
): PublishedProduct[] {
  const cutoff = now.getTime()
  const byKey = new Map<string, CompanyKnowledgeEntry>()
  for (const row of rows) {
    if (row.category !== 'product' || !row.product) continue
    if (row.status !== 'published') continue
    if (row.expiresAt && Date.parse(row.expiresAt) <= cutoff) continue
    // The profile's own lifecycle is a second archive: a retired product is not
    // marketable even while its knowledge entry stays published.
    if (!isMarketableProduct(row.product)) continue
    const current = byKey.get(row.key)
    if (!current || row.version > current.version) byKey.set(row.key, row)
  }

  return [...byKey.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((row) => {
      const product = row.product as CompanyProductProfile
      return {
        id: row.id,
        key: row.key,
        name: product.name,
        title: row.title,
        description: product.description,
        website: product.website,
        status: product.status,
        version: row.version,
        approvedBy: row.approvedBy,
        approvedAt: row.approvedAt,
        approvedClaims: product.approvedClaims,
        prohibitedClaims: product.prohibitedClaims,
        profile: product,
      }
    })
}

/** Published products for an org, ready for marketing mode and the claim gate. */
export async function listPublishedProducts(
  client: DbClient,
  orgId: string,
): Promise<PublishedProduct[]> {
  return projectPublishedProducts(await listPublished(client, orgId))
}

function factCategory(factType: string | null | undefined): KnowledgeCategory {
  if (!factType) return 'claim'
  if (factType === 'price') return 'pricing'
  if (factType === 'case') return 'case_study'
  if (factType === 'process') return 'playbook'
  if (factType.startsWith('industry')) return 'ideal_customer'
  if (factType.startsWith('play')) return 'playbook'
  return 'claim'
}

/**
 * Import the approved static knowledge and existing facts into keys that do not
 * exist yet. Never touches an existing entry in any status: information already
 * present is preserved, not overwritten.
 */
export async function importMissingKnowledge(
  client: DbClient,
  orgId: string,
  actorRepId: string,
): Promise<{ imported: string[]; skipped: string[] }> {
  const candidates: Array<{
    key: string
    category: KnowledgeCategory
    title: string
    body: string
    source: string
    status: KnowledgeStatus
  }> = [
    ...COMPANY_CAPABILITIES.map((capability) => ({
      key: `capability:${capability.id}`,
      category: 'capability' as const,
      title: capability.label,
      body: capability.description,
      source: 'seed:company-knowledge.ts',
      status: 'published' as const,
    })),
    ...PRODUCT_ASSETS.map((asset) => ({
      key: `product:${asset.name.toLowerCase()}`,
      category: 'product' as const,
      title: asset.name,
      body: asset.capability,
      source: 'seed:company-knowledge.ts',
      status: 'published' as const,
    })),
  ]

  const facts = await client
    .from('facts')
    .select('label, value, fact_type')
    .eq('organization_id', orgId)
    .limit(1000)
  if (facts.error) throw facts.error
  for (const fact of (facts.data ?? []) as Array<{ label: string; value: string; fact_type: string | null }>) {
    candidates.push({
      key: `fact:${slugify(fact.label)}`,
      category: factCategory(fact.fact_type),
      title: fact.label,
      body: fact.value,
      source: 'import:facts',
      status: 'draft',
    })
  }

  const { data, error } = await client
    .from(ENTRIES_TABLE)
    .select('key')
    .eq('organization_id', orgId)
    .limit(5000)
  if (error) throw error
  const present = new Set(((data ?? []) as Array<{ key: string }>).map((row) => row.key))
  const imported: string[] = []
  const skipped: string[] = []

  const now = new Date().toISOString()
  for (const candidate of candidates) {
    if (present.has(candidate.key)) {
      skipped.push(candidate.key)
      continue
    }
    const payload: Record<string, unknown> = {
      organization_id: orgId,
      key: candidate.key,
      category: candidate.category,
      title: candidate.title,
      body: candidate.body,
      source: candidate.source,
      status: candidate.status,
      version: 1,
      created_by: actorRepId,
      created_at: now,
      updated_at: now,
    }
    const { data: inserted, error: insertError } = await client
      .from(ENTRIES_TABLE)
      .insert(payload)
      .select('*')
      .single()
    if (insertError) throw insertError
    const entry = mapEntry(inserted as Record<string, unknown>)
    await insertRevision(client, entry, 'imported', actorRepId)
    present.add(entry.key)
    imported.push(entry.key)
  }

  return { imported, skipped }
}
