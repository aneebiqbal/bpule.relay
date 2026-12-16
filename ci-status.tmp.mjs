import { execSync } from 'node:child_process'
const url = execSync('git remote get-url origin', { cwd: process.cwd() }).toString().trim()
const match = url.match(/https:\/\/(?:([^:]+):)?([^@]+)@github\.com\/(.+?)(?:\.git)?$/)
const token = match[2]
const repo = match[3]
const sha = process.argv[2] ?? 'a8e0c149be62fac56c0db3c1aae7d1844fc7d570'
const headers = { Authorization: `Bearer ${token}`, 'User-Agent': 'relay-upwork-mission', Accept: 'application/vnd.github+json' }
const status = await fetch(`https://api.github.com/repos/${repo}/commits/${sha}/status`, { headers })
const body = await status.json()
console.log('combined', body.state)
for (const check of body.statuses ?? []) console.log(' ', check.context, check.state, check.target_url ?? '')
const checks = await fetch(`https://api.github.com/repos/${repo}/commits/${sha}/check-runs`, { headers })
const runs = await checks.json()
for (const run of runs.check_runs ?? []) {
  console.log('  run:', run.name, run.status, run.conclusion)
  if (run.name === 'release-gate' && run.output) {
    console.log('    title:', run.output.title)
    console.log('    summary:', String(run.output.summary ?? '').slice(0, 1500))
  }
}
