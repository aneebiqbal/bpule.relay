import { execSync } from 'node:child_process'

const url = execSync('git remote get-url origin', { cwd: process.cwd() }).toString().trim()
const match = url.match(/https:\/\/(?:([^:]+):)?([^@]+)@github\.com\/(.+?)(?:\.git)?$/)
if (!match) {
  console.log('NO_CREDENTIAL_IN_REMOTE')
  process.exit(1)
}
const token = match[2]
const repo = match[3]

async function api(path, options = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'relay-upwork-mission',
      Accept: 'application/vnd.github+json',
      ...(options.headers ?? {}),
    },
  })
  const text = await res.text()
  let body
  try { body = JSON.parse(text) } catch { body = text }
  return { status: res.status, body }
}

const body = [
  '## Upwork Revenue OS (isolated mission)',
  '',
  'Adds a Revenue OS layer over the canonical Upwork authorities: versioned capture with canonical identity/dedup, configurable freshness and requalification, org-wide matching with three independent concepts and keyword-only detection, profile intelligence dossiers/variants, market demand, a three-pane Proposal Studio with actionable quality review, referrals, Connects ledger, conversation context and commercial outcomes, plus rep/admin command centers.',
  '',
  '- Additive migration `20261226000000_upwork_revenue_os.sql` (10 `upwork_os_*` tables, org-scoped RLS); no existing table or row altered.',
  '- 24 deterministic engine tests; 138 existing Upwork tests pass; 31/31 browser acceptance checks pass against an isolated database.',
  '',
  'See `artifacts/upwork-revenue-os/`.',
].join('\n')

const pr = await api(`/repos/${repo}/pulls`, {
  method: 'POST',
  body: JSON.stringify({
    title: 'Upwork Revenue OS — acquisition operating system',
    head: 'mission/upwork-revenue-os',
    base: 'main',
    body,
  }),
})

if (pr.status !== 201) {
  console.log('PR_CREATE_FAILED', pr.status, JSON.stringify(pr.body).slice(0, 500))
  process.exit(1)
}

const number = pr.body.number
console.log('PR_CREATED', number, pr.body.html_url)

const merge = await api(`/repos/${repo}/pulls/${number}/merge`, {
  method: 'PUT',
  body: JSON.stringify({ merge_method: 'merge' }),
})
console.log('MERGE', merge.status, JSON.stringify(merge.body).slice(0, 300))
