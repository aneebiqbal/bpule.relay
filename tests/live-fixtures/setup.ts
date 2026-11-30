/**
 * Per-file fixture repair.
 *
 * `tests/live-global-setup.ts` provisions once for the whole run. A suite may
 * legitimately mutate the canonical chain (the V6.1.1 acceptance restore
 * re-seats an operator without re-writing eligibility), so the canonical rows
 * are re-asserted before every file. Idempotent, and it touches only the
 * canonical ids.
 */
import { beforeAll } from 'vitest'
import { provisionLiveFixtures } from './provision'

beforeAll(async () => {
  await provisionLiveFixtures()
}, 120_000)
