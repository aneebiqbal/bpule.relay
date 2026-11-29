import type { DbClient } from '@/lib/db/types'
import { SqlImageUsageStore } from './sql-store'
import { resolveDailyImageLimit, type ImageUsageStore } from './types'
import { resolveWorkLimits } from '@/lib/content/work-limits'

export * from './types'
export * from './cost'
export { SqlImageUsageStore }

/** Build the durable store for one request's identity-bound client. */
export function createImageUsageStore(client: DbClient, dailyLimit: number = resolveDailyImageLimit()): ImageUsageStore {
  return new SqlImageUsageStore(client, dailyLimit, resolveWorkLimits())
}
