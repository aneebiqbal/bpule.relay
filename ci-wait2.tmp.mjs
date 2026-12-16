import { execSync } from 'node:child_process'
const url = execSync('git remote get-url origin', { cwd: process.cwd() }).toString().trim()
const match = url.match(/https:\/\/(?:([^:]+):)?([^@]+)@github\.com\/(.+?)(?:\.git)?$/)
const token = match[2]
const repo = match[3]
const sha = process.argv[2]
const headers = { Authorization: `Bearer ${token}`, 'User-Agent': 'relay-upwork-mission', Accept: 'application/vnd.github+json' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
for (let attempt = 1; attempt <= 30; attempt++) {
  const statusRes = await fetch(`https://api.github.com/repos/${repo}/commits/${sha}/status`, { headers })
  const status = await statusRes.json()
  const checksRes = await fetch(`https://api.github.com/repos/${repo}/commits/${sha}/check-runs`, { headers })
  const checks = await checksRes.json()
  const runs = (checks.check_runs ?? []).map((r) => `${r.name}:${r.status}${r.conclusion ? '/' + r.conclusion : ''}`)
  console.log(`[${attempt}] combined=${status.state} :: ${runs.join(' ')}`)
  const pending = (checks.check_runs ?? []).filter((r) => r.status !== 'completed')
  const failed = (checks.check_runs ?? []).filter((r) => r.conclusion === 'failure')
  if (pending.length === 0) {
    console.log('CI_COMPLETE state=' + status.state + (failed.length ? ' FAILED=' + failed.map((f) => f.name).join(',') : ''))
    process.exit(failed.length ? 2 : 0)
  }
  await sleep(20_000)
}
console.log('CI_TIMEOUT')
process.exit(3)
