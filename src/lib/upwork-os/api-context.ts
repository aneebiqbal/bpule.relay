/**
 * Request context shared by every Revenue OS route.
 */
import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { getAuthContext, type AuthContext } from '@/lib/auth/organization'
import { loadSenderProfiles } from '@/lib/relay/routing-context'
import { filterSendersByChannel, type SenderProfile } from '@/lib/relay/sender-routing-engine'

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
 * Every active Upwork profile in the organization. Org-wide matching must not
 * be restricted to the currently selected profile, so this is the full eligible
 * set, not the acting rep's assignment. Eligibility is the active Upwork
 * channel identity, never the legacy `profiles.platform` column.
 */
export async function loadOrgUpworkSenders(store: OsContext['store'], authCtx: AuthContext): Promise<SenderProfile[]> {
  const senders = await loadSenderProfiles(store.getSupabaseClient(), authCtx.orgId, authCtx.repId, null)
  return filterSendersByChannel(senders, 'upwork')
}

export function serverError(error: unknown) {
  const message = error instanceof Error ? error.message : 'Unexpected server error.'
  return NextResponse.json({ error: message }, { status: 500 })
}
