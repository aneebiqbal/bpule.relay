/**
 * Release-gate certification for the manual production deploy.
 *
 * A merge to `main` no longer deploys by itself, but the dispatch path also
 * must not become a way around engineering certification: typing "I APPROVE"
 * authorizes the operator, it does not certify the artifact. This script fails
 * unless every required check run for the exact commit being released has
 * completed successfully.
 *
 * Usage:
 *   node scripts/release-gate-certification.mjs --sha <full-sha>
 *     [--repo owner/name] [--token <github-token>]
 *     [--require lint-typecheck-build,test,release-gate]
 *     [--timeout-minutes 30] [--interval-seconds 20]
 *
 * Exit codes: 0 certified, 1 missing/failed check or timeout, 2 usage error.
 */
import { parseArgs } from 'node:util'

const {
  values: {
    sha,
    repo = process.env.GITHUB_REPOSITORY,
    token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN,
    require: requireArg,
    'timeout-minutes': timeoutMinutesArg = '30',
    'interval-seconds': intervalSecondsArg = '20',
  },
} = parseArgs({
  options: {
    sha: { type: 'string' },
    repo: { type: 'string' },
    token: { type: 'string' },
    require: { type: 'string' },
    'timeout-minutes': { type: 'string' },
    'interval-seconds': { type: 'string' },
  },
})

const REQUIRED = (requireArg ?? 'lint-typecheck-build,test,release-gate')
  .split(',')
  .map((name) => name.trim())
  .filter(Boolean)
const TIMEOUT_MS = Number(timeoutMinutesArg) * 60_000
const INTERVAL_MS = Number(intervalSecondsArg) * 1000

function fail(message) {
  console.error(`::error::${message}`)
  process.exit(1)
}

if (!/^[\da-f]{40}$/i.test(sha ?? '')) fail('--sha must be a full 40-character commit SHA')
if (!repo || !repo.includes('/')) fail('repository is required (GITHUB_REPOSITORY or --repo)')
if (!token) fail('a GitHub token is required (GITHUB_TOKEN or --token)')

const api = `https://api.github.com/repos/${repo}/commits/${sha}/check-runs?per_page=100`

async function fetchCheckRuns() {
  const response = await fetch(api, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'relay-release-gate',
    },
  })
  if (response.status === 404) fail(`no check runs found for ${sha}; push the commit so CI runs before deploying`)
  if (!response.ok) fail(`check-run lookup failed: HTTP ${response.status} ${await response.text()}`)
  const body = await response.json()
  return Array.isArray(body.check_runs) ? body.check_runs : []
}

/** Latest run per check name: repeated runs for one commit must not mask a red retry. */
function latestByName(runs) {
  const latest = new Map()
  for (const run of runs) {
    const key = String(run.name)
    const previous = latest.get(key)
    if (!previous || Number(run.id) > Number(previous.id)) latest.set(key, run)
  }
  return latest
}

function describe(run) {
  return `${run.name}: ${run.status}/${run.conclusion ?? 'pending'}`
}

const deadline = Date.now() + TIMEOUT_MS
let lastSummary = []

for (;;) {
  const latest = latestByName(await fetchCheckRuns())
  const missing = REQUIRED.filter((name) => !latest.has(name))
  const pending = REQUIRED.filter((name) => latest.get(name)?.status !== 'completed')
  const failed = REQUIRED.filter(
    (name) => latest.get(name)?.status === 'completed' && latest.get(name)?.conclusion !== 'success',
  )
  lastSummary = [
    ...missing.map((name) => `${name}: not run`),
    ...pending.map((name) => describe(latest.get(name))),
    ...failed.map((name) => describe(latest.get(name))),
  ]

  if (missing.length === 0 && pending.length === 0 && failed.length === 0) {
    console.log(`release gate certified for ${sha}: ${REQUIRED.join(', ')} all succeeded`)
    process.exit(0)
  }

  if (Date.now() + INTERVAL_MS > deadline) {
    console.error(`release gate not satisfied for ${sha}`)
    for (const line of lastSummary) console.error(`  - ${line}`)
    fail(`${REQUIRED.join(', ')} must complete successfully for the exact release SHA before deployment`)
  }

  console.log(`waiting on release gate for ${sha}: ${lastSummary.join('; ')}`)
  await new Promise((resolve) => setTimeout(resolve, INTERVAL_MS))
}
