/**
 * READ-ONLY: show which failure type trips the runtime circuit breaker.
 * Calls recordFailure directly (no network) and prints the health entry.
 *
 *   npx tsx scripts/qa/health-breaker-probe.mts
 */
import { recordFailure, getHealth, resetHealth } from '@/lib/ai/runtime/health'

const provider = 'openai'
const model = 'gpt-4o-mini'
const cred = 'openai-primary'

resetHealth()
const kinds: Array<'rate_limit' | 'malformed'> = ['rate_limit', 'rate_limit', 'rate_limit']
for (const [i, kind] of kinds.entries()) {
  recordFailure(provider, model, cred, kind, 100)
  const h = getHealth(provider, model, cred)
  console.log(JSON.stringify({
    afterFailure: i + 1,
    failureType: kind,
    consecutiveFailures: h.consecutiveFailures,
    malformedResponses: h.malformedResponses,
    rateLimits: h.rateLimits,
    status: h.status,
    available: h.status !== 'UNHEALTHY',
  }))
}
