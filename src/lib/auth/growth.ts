import { redirect } from 'next/navigation'
import { getCurrentUser } from './current'
import { can, getAuthContext } from './organization'
import { GROWTH_ORGANIZATION_ID } from '@/lib/growth/org'

/**
 * Growth Engine Authorization
 *
 * Growth analytics belong to the Breakthrough Pulse internal organization.
 * Access requires BOTH membership of that organization and the
 * `ACCESS_RELAY_GROWTH` capability, so a marketing specialist can work without
 * unrestricted administrator or owner privileges. Every read is additionally
 * constrained by the table RLS policy, which is the tenant-isolation boundary.
 */

export const GROWTH_CAPABILITY = 'ACCESS_RELAY_GROWTH'

export async function hasGrowthAccess(): Promise<boolean> {
  return (await resolveGrowthAccess()) !== null
}

async function resolveGrowthAccess(): Promise<{
  repId: string
  orgId: string
  orgName: string
} | null> {
  const user = await getCurrentUser()
  if (!user) return null
  // Auth context is canonical — never trust reps.role alone (may be stale after demotion)
  const authCtx = await getAuthContext().catch(() => null)
  if (!authCtx) return null
  if (authCtx.orgId !== GROWTH_ORGANIZATION_ID) return null
  if (!can(authCtx, GROWTH_CAPABILITY)) return null
  return {
    repId: authCtx.repId,
    orgId: authCtx.orgId,
    orgName: authCtx.orgName,
  }
}

export async function requireGrowthAccess(): Promise<{
  repId: string
  orgId: string
  orgName: string
}> {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const access = await resolveGrowthAccess()
  if (!access) {
    redirect('/dashboard')
  }

  return access
}

export async function assertGrowthAccessAPI(): Promise<{
  repId: string
  orgId: string
}> {
  const user = await getCurrentUser()
  if (!user) {
    throw new GrowthAuthError('Not signed in.', 401)
  }
  const access = await resolveGrowthAccess()
  if (!access) {
    throw new GrowthAuthError('Growth access required.', 403)
  }
  return {
    repId: access.repId,
    orgId: access.orgId,
  }
}

export class GrowthAuthError extends Error {
  constructor(message: string, public status: number) {
    super(message)
    this.name = 'GrowthAuthError'
  }
}
