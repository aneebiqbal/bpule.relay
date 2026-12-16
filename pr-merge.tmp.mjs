import { execSync } from 'node:child_process'
const url = execSync('git remote get-url origin', { cwd: process.cwd() }).toString().trim()
const match = url.match(/https:\/\/(?:([^:]+):)?([^@]+)@github\.com\/(.+?)(?:\.git)?$/)
const token = match[2]
const repo = match[3]
const number = 105

const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'relay-upwork-mission', Accept: 'application/vnd.github+json' }

const current = await fetch(`https://api.github.com/repos/${repo}/pulls/${number}`, { headers })
const pr = await current.json()
console.log('PR', pr.number, pr.state, 'mergeable_state=', pr.mergeable_state, 'mergeable=', pr.mergeable)

const merge = await fetch(`https://api.github.com/repos/${repo}/pulls/${number}/merge`, {
  method: 'PUT',
  headers,
  body: JSON.stringify({ merge_method: 'merge' }),
})
const body = await merge.text()
console.log('MERGE_STATUS', merge.status, body.slice(0, 400))
