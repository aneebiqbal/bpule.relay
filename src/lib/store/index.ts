import { getSupabaseAuthClient } from '@/lib/supabase/server'
import { createSupabaseStorage } from '@/lib/storage/supabase-storage'
import { createPostgresStorage } from '@/lib/storage/postgres-storage'
import { cache } from 'react'
import type { ScoutStore } from '@/lib/store/types'
import { SupabaseStore } from '@/lib/store/supabase-store'
import { getDemoStore } from '@/lib/store/demo-registry'
import { isDemoMode } from '@/lib/ai/config'
import { getCurrentUser } from '@/lib/auth/current'
import { getAuthContext } from '@/lib/auth/organization'
import { currentDbProvider, getDbClient } from '@/lib/db/provider'
import { createSupabaseAssignmentStore } from '@/lib/store/assignment-store'
import { configureAssignmentStore } from '@/lib/content/collaboration/store'

/**
 * Request-scoped store. Cached so a layout, page and any nested callers share
 * one database client (and its rulebook/rate caches) instead of rebuilding the
 * store and re-resolving the signed-in rep on every call.
 *
 * The provider is chosen by `RELAY_DB_PROVIDER`:
 *   - `supabase` (default) — the per-request user-scoped PostgREST client
 *   - `neon`              — a client carrying the RLS identity in a session GUC
 */
export const createScoutStore = cache(async (): Promise<ScoutStore> => {
  const user = await getCurrentUser()
  if (!user) throw new Error('No signed-in rep for this request')

  if (isDemoMode()) {
    return getDemoStore(user.rep)
  }

  // Neon and standard Postgres carry the RLS identity in a session GUC, so
  // they need the signed-in user id. Supabase (PostgREST) does not.
  const provider = currentDbProvider()
  const identityBound = provider !== 'supabase'
  const client = identityBound ? await getDbClient(user.authUserId) : await getDbClient()
  // Organization role, not reps.role: a manager with MANAGE_TEAM_TARGETS or
  // MANAGE_REVENUE_IDENTITIES is authorized by the route and must not be rejected
  // by the store's legacy bootstrap-role gate.
  const auth = await getAuthContext().catch(() => null)
  const canManageTeamConfig = Boolean(
    auth && (
      auth.isAdmin ||
      auth.capabilities.has('MANAGE_TEAM_TARGETS') ||
      auth.capabilities.has('MANAGE_REVENUE_IDENTITIES')
    ),
  )
  // Draft collaboration binds the canonical identity-bound client to the
  // assignment store. Idempotent: re-binding the same client is harmless.
  configureAssignmentStore(createSupabaseAssignmentStore(client))

  return new SupabaseStore(
    user.rep,
    client,
    user.organization,
    // Object storage follows the database provider: Supabase for the rollback
    // path, Aiven Postgres otherwise.
    provider === 'supabase'
      ? createSupabaseStorage((await getSupabaseAuthClient()).storage)
      : createPostgresStorage(client),
    canManageTeamConfig,
  )
})

export { getCurrentUser }
