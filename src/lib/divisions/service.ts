/**
 * Organization divisions — an owner-configured classification authority.
 *
 * A division is a label used for filtering Team, assignment management and
 * reports. It never grants or removes channel access, and it is deliberately
 * separate from a person's professional identity and permission role.
 */
import type { DbClient } from '@/lib/db/types'

export interface Division {
  id: string
  name: string
  archived: boolean
  assignedCount: number
}

export async function listDivisions(client: DbClient, orgId: string): Promise<Division[]> {
  const { data, error } = await client
    .from('organization_divisions')
    .select('id, name, archived')
    .eq('organization_id', orgId)
    .order('name', { ascending: true })
    .limit(500)
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as Array<{ id: string; name: string; archived: boolean }>
  const counts = new Map<string, number>()
  const { data: repRows } = await client
    .from('reps')
    .select('division_id')
    .eq('organization_id', orgId)
    .limit(5000)
  for (const row of ((repRows ?? []) as Array<{ division_id: string | null }>)) {
    if (!row.division_id) continue
    counts.set(row.division_id, (counts.get(row.division_id) ?? 0) + 1)
  }
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    archived: row.archived,
    assignedCount: counts.get(row.id) ?? 0,
  }))
}

export async function createDivision(client: DbClient, orgId: string, name: string): Promise<Division> {
  const clean = name.trim().slice(0, 120)
  if (!clean) throw new Error('A division name is required.')
  const { data: existing } = await client
    .from('organization_divisions')
    .select('id')
    .eq('organization_id', orgId)
    .eq('name', clean)
    .maybeSingle()
  if (existing) throw new Error('That division already exists.')
  const { data, error } = await client
    .from('organization_divisions')
    .insert({ organization_id: orgId, name: clean })
    .select('id, name, archived')
    .single()
  if (error) throw new Error(error.message)
  return { id: data.id, name: data.name, archived: data.archived, assignedCount: 0 }
}

export async function renameDivision(client: DbClient, orgId: string, id: string, name: string): Promise<void> {
  const clean = name.trim().slice(0, 120)
  if (!clean) throw new Error('A division name is required.')
  const { error } = await client
    .from('organization_divisions')
    .update({ name: clean, archived: false, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('organization_id', orgId)
  if (error) throw new Error(error.message)
}

export async function archiveDivision(client: DbClient, orgId: string, id: string): Promise<void> {
  const { error } = await client
    .from('organization_divisions')
    .update({ archived: true, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('organization_id', orgId)
  if (error) throw new Error(error.message)
  // Archiving a division must not rewrite anyone's history; it clears the label.
  const { error: clearError } = await client
    .from('reps')
    .update({ division_id: null })
    .eq('organization_id', orgId)
    .eq('division_id', id)
  if (clearError) throw new Error(clearError.message)
}

/**
 * Assign a division to a rep. Owner-gated at the route: a division is a
 * classification, never an access change.
 */
export async function assignDivision(client: DbClient, orgId: string, repId: string, divisionId: string | null): Promise<void> {
  if (divisionId) {
    const { data: division, error } = await client
      .from('organization_divisions')
      .select('id')
      .eq('id', divisionId)
      .eq('organization_id', orgId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!division) throw new Error('Division not found in this organization.')
  }
  const { error } = await client
    .from('reps')
    .update({ division_id: divisionId })
    .eq('id', repId)
    .eq('organization_id', orgId)
  if (error) throw new Error(error.message)
}
