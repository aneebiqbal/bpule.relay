import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
const url = execSync('git remote get-url origin', { cwd: process.cwd() }).toString().trim()
const match = url.match(/https:\/\/(?:([^:]+):)?([^@]+)@github\.com\/(.+?)(?:\.git)?$/)
const token = match[2]
const repo = match[3]
const sha = 'a8e0c149be62fac56c0db3c1aae7d1844fc7d570'
const headers = { Authorization: `Bearer ${token}`, 'User-Agent': 'relay-upwork-mission', Accept: 'application/vnd.github+json' }
const runsRes = await fetch(`https://api.github.com/repos/${repo}/actions/runs?head_sha=${sha}&per_page=10`, { headers })
const runs = await runsRes.json()
for (const run of runs.workflow_runs ?? []) {
  console.log('RUN', run.id, run.name, run.status, run.conclusion)
  const jobsRes = await fetch(`https://api.github.com/repos/${repo}/actions/runs/${run.id}/jobs`, { headers })
  const jobs = await jobsRes.json()
  for (const job of jobs.jobs ?? []) {
    console.log('  JOB', job.name, job.status, job.conclusion)
    if (job.conclusion === 'failure') {
      const logRes = await fetch(`https://api.github.com/repos/${repo}/actions/jobs/${job.id}/logs`, { headers })
      const log = await logRes.text()
      writeFileSync('/private/var/folders/m_/fv6fjwk9751_3_tknv5ff7ww0000gn/T/opencode/release-gate.log', log)
      console.log('  log saved', log.length)
    }
  }
}
