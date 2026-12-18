import { defineConfig } from 'vitest/config'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'

const dirname = path.dirname(fileURLToPath(import.meta.url))

// Load .env.local for tests that need AI provider credentials
config({ path: path.resolve(dirname, '.env.local') })

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Live-DB tests run in the serial `test:live` gate; running them in
    // parallel with the unit suite makes them race on the shared database.
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      'tests/lead-sender-profile-visibility.test.ts',
      'tests/migration-version-contracts.test.ts',
      'tests/neon-adapter-contracts.test.ts',
      'tests/operator-visibility.live.test.ts',
      'tests/plan-progress-contracts.test.ts',
      'tests/profile-ownership-contracts.test.ts',
      'tests/studio-draft-live.test.ts',
      'tests/work-limits-live.test.ts',
      'tests/studio-research-live.test.ts',
      'tests/studio-research-worker-live.test.ts',
      'tests/research-live.test.ts',
      'tests/profile-truth-parity.test.ts',
      'tests/relay-app-integration.test.ts',
      'tests/responsibility-coverage-contracts.test.ts',
      'tests/runtime-request-paths.test.ts',
      'tests/v6-live-coverage-acceptance.test.ts',
      'tests/v61-completion-idempotency.test.ts',
      'tests/v611-multi-operator-acceptance.test.ts',
      'tests/v611-multi-operator-contracts.test.ts',
      'tests/v63-enrichment-behavior.test.ts',
      'tests/v63-provider-discovery-contracts.test.ts',
      'tests/v631-email-target-contracts.test.ts',
      'tests/v631-live-provider.test.ts',
      'tests/v631-provider-rls-contracts.test.ts',
      'tests/v631-stale-job-reaper.test.ts',
      'tests/v632-health-parity.test.ts',
      'tests/v632-live-discovery.test.ts',
      // These read a populated database whenever SERVICE_DATABASE_URL is set
      // and gate only on that, so they must run in the serial live gate too.
      'tests/accountability-service.test.ts',
      'tests/job-retention-contracts.test.ts',
      'tests/job-discovery-ingest.live.test.ts',
      'tests/v205-matching-context.live.test.ts',
      // Live-provider regression: it asserts the model (not the deterministic
      // fallback) produced the decision, so it belongs to the non-gating
      // `qa:live-provider` smoke gate, never the deterministic release suite.
      'tests/intelligence-v3/live-abdulhakim.test.ts',
    ],
    testTimeout: 120_000,
    // Live-DB suites do several sequential writes in beforeEach/afterAll; the
    // 5s default hook timeout aborted them mid-fixture and leaked state.
    hookTimeout: 120_000,
    teardownTimeout: 120_000,
  },
  resolve: {
    alias: {
      '@': path.resolve(dirname, './src'),
      // @neon/auth imports `next/headers` as a bare specifier; vitest resolves
      // it through the filesystem rather than through Next's export map.
      'next/headers': path.resolve(dirname, 'node_modules/next/headers.js'),
    },
  },
})
