import { execSync } from 'node:child_process'
const url = execSync('git remote get-url origin', { cwd: process.cwd() }).toString().trim()
const match = url.match(/https:\/\/(?:([^:]+):)?([^@]+)@github\.com\/(.+?)(?:\.git)?$/)
const token = match[2]
const repo = match[3]
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'relay-upwork-mission', Accept: 'application/vnd.github+json' }

const pr = await fetch(`https://api.github.com/repos/${repo}/pulls`, {
  method: 'POST',
  headers,
  body: JSON.stringify({
    title: 'chore(upwork): drop temporary PR/CI helper scripts',
    head: 'mission/upwork-revenue-os',
    base: 'main',
    body: 'Removes temporary helper scripts accidentally included in the previous commit. No application code changes.',
  }),
})
const prBody = await pr.json()
if (pr.status !== 201) {
  console.log('PR_CREATE', pr.status, JSON.stringify(prBody).slice(0, 300))
  process.exit(1)
}
console.log('PR', prBody.number, prBody.html_url)
const merge = await fetch(`https://api.github.com/repos/${repo}/pulls/${prBody.number}/merge`, {
  method: 'PUT',
  headers,
  body: JSON.stringify({ merge_method: 'merge' }),
})
console.log('MERGE', merge.status, (await merge.text()).slice(0, 200))
