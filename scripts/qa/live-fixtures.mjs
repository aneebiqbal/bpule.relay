#!/usr/bin/env node
/**
 * Standalone provisioning / verification for the canonical live fixtures.
 *
 *   node scripts/qa/live-fixtures.mjs             # provision, then verify
 *   node scripts/qa/live-fixtures.mjs --verify    # verify only
 *   node scripts/qa/live-fixtures.mjs --cleanup   # remove only what we created
 *
 * The same code runs in `tests/live-global-setup.ts`, so the suite and this
 * script cannot drift. Refuses any production-like database before connecting.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(dirname, '../..')

config({ path: path.join(root, '.env.test') })
config({ path: path.join(root, '.env.local') })

const { provisionLiveFixtures, verifyLiveFixtures, cleanupLiveFixtures } = await import(
  path.join(root, 'tests/live-fixtures/provision.ts')
)

const mode = process.argv.includes('--cleanup') ? 'cleanup' : process.argv.includes('--verify') ? 'verify' : 'provision'

try {
  if (mode === 'cleanup') {
    await cleanupLiveFixtures()
    console.log(JSON.stringify({ mode, cleaned: true }, null, 1))
  } else if (mode === 'verify') {
    const summary = await verifyLiveFixtures()
    console.log(JSON.stringify({ mode, ...summary }, null, 1))
  } else {
    await provisionLiveFixtures()
    const summary = await verifyLiveFixtures()
    console.log(JSON.stringify({ mode, ...summary }, null, 1))
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
