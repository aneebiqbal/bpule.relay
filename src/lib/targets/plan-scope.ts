/**
 * Channel-plan scope helpers.
 *
 * The daily requirement belongs to a channel identity, never to an operator.
 * Consumers that still think in terms of "the rep's target" resolve the current
 * owner through the channel's PRIMARY seat. Shared operators contribute to the
 * same plan; they never get a second requirement.
 */
import type { DbClient } from '@/lib/db/types'
import { loadIdentityChains } from '@/lib/profiles/chain'

/**
 * Map each revenue identity to the rep who currently owns that channel. Used
 * only to project the channel-owned plan onto rep-scoped consumers.
 */
export async function primaryRepByIdentity(
  client: DbClient,
  orgId: string,
  identityIds: readonly string[],
): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  const ids = [...new Set(identityIds)].filter(Boolean)
  if (ids.length === 0) return result

  const chains = await loadIdentityChains(client, orgId, ids)
  for (const [identityId, chain] of chains) {
    if (chain.primaryRepId) result.set(identityId, chain.primaryRepId)
  }
  return result
}
