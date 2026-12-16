import { execSync } from 'node:child_process'
const url = execSync('git remote get-url origin', { cwd: process.cwd() }).toString().trim()
const match = url.match(/https:\/\/(?:([^:]+):)?([^@]+)@github\.com\/(.+?)(?:\.git)?$/)
const token = match[2]
const repo = match[3]
const res = await fetch(`https://api.github.com/repos/${repo}/pulls?head=${encodeURIComponent('aneebiqbal:mission/upwork-revenue-os')}&state=all`, {
  headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'relay-upwork-mission', Accept: 'application/vnd.github+json' },
})
const prs = await res.json()
console.log(JSON.stringify(prs.map((p) => ({ number: p.number, state: p.state, merged: p.merged, title: p.title, url: p.html_url, base: p.base.ref, head: p.head.ref })), null, 1))
