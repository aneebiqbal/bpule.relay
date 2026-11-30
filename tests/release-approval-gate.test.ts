/**
 * Production release approval gate.
 *
 * A push or merge to main must never silently deploy. The deploy workflow is
 * manual-only and carries two explicit gates: a required "I APPROVE" dispatch
 * input and the protected `Production` environment. CI still runs on push/PR.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8')

describe('production release approval gate', () => {
  const deploy = read('.github/workflows/deploy.yml')
  const ci = read('.github/workflows/ci.yml')

  it('deploy has no push or pull_request trigger', () => {
    expect(deploy).not.toMatch(/^\s*push:\s*$/m)
    expect(deploy).not.toMatch(/^\s*pull_request:\s*$/m)
    expect(deploy).toMatch(/^\s*workflow_dispatch:\s*$/m)
  })

  it('deploy requires an explicit confirmation and a protected environment', () => {
    expect(deploy).toMatch(/environment:\s*production/i)
    expect(deploy).toMatch(/confirm_production_release/)
    expect(deploy).toMatch(/I APPROVE/)
  })

  it('CI still runs on push and pull_request', () => {
    expect(ci).toMatch(/^\s*push:\s*$/m)
    expect(ci).toMatch(/^\s*pull_request:\s*$/m)
  })
})
