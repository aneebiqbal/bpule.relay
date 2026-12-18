/**
 * Request context shared by every Revenue OS route.
 */
import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { getAuthContext, type AuthContext } from '@/lib/auth/organization'
import { loadSenderProfiles } from '@/lib/relay/routing-context'
import { normalizeChannel } from '@/lib/profiles/channel'
import type { SenderProfile } from '@/lib/relay/sender-routing-engine'

export interface OsContext {
  store: Awaited<ReturnType<typeof createScoutStore>>
  authCtx: AuthContext
}

export async function osContext(): Promise<OsContext | null> {
  try {
    const store = await createScoutStore()
    const authCtx = await getAuthContext()
    if (!authCtx) return null
    return { store, authCtx }
  } catch {
    return null
  }
}

export function unauthorized() {
  return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
}

export function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 })
}

/**
 * The canonical Upwork sender set: profiles that hold an active Upwork
 * revenue identity. The `profiles.platform` column is not an eligibility
 * authority — it defaults to `linkedin` on import and disagrees with the
 * assignment that actually makes a profile executable on Upwork.
 */
export async function loadOrgUpworkSenderIds(
  store: OsContext['store'],
  orgId: string,
): Promise<Set<string>> {
  const client = store.getSupabaseClient()
  const ids = new Set<string>()
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await client
      .from('revenue_identities')
      .select('id, profile_id, channel, status')
      .eq('organization_id', orgId)
      .order('id', { ascending: true })
      .range(offset, offset + 499)
    if (error) throw error
    for (const row of (data ?? []) as Array<{ id: string; profile_id: string | null; channel: string; status: string }>) {
      if (row.status === 'archived') continue
      if (normalizeChannel(row.channel) !== 'upwork') continue
      if (row.profile_id) ids.add(row.profile_id)
    }
    if ((data ?? []).length < 500) break
  }
  return ids
}

/**
 * Every active Upwork profile in the organization. Org-wide matching must not
 * be restricted to the currently selected profile, so this is the full eligible
 * set, not the acting rep's assignment.
 */
export async function loadOrgUpworkSenders(store: OsContext['store'], authCtx: AuthContext): Promise<SenderProfile[]> {
  const ids = await loadOrgUpworkSenderIds(store, authCtx.orgId)
  return loadSenderProfiles(store.getSupabaseClient(), authCtx.orgId, authCtx.repId, ids)
}

export function serverError(error: unknown) {
  const message = error instanceof Error ? error.message : 'Unexpected server error.'
  return NextResponse.json({ error: message }, { status: 500 })
}
