/**
 * Production deploy pipeline.
 *
 * Merges to main deploy automatically. A manual `workflow_dispatch` still
 * requires the explicit "I APPROVE" input, which keeps rollbacks and pinned-SHA
 * deploys deliberate. CI still runs on push/PR.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8')

describe('production deploy pipeline', () => {
  const deploy = read('.github/workflows/deploy.yml')
  const ci = read('.github/workflows/ci.yml')

  it('deploy triggers on push to main and on manual dispatch', () => {
    expect(deploy).toMatch(/^\s*push:\s*$/m)
    expect(deploy).toMatch(/^\s*branches:\s*\[main\]/m)
    expect(deploy).toMatch(/^\s*workflow_dispatch:\s*$/m)
  })

  it('manual dispatch still requires the explicit confirmation', () => {
    expect(deploy).toMatch(/confirm_production_release/)
    expect(deploy).toMatch(/I APPROVE/)
    expect(deploy).toMatch(/github\.event_name == 'workflow_dispatch'/)
  })

  it('the release activates through the shared script and prunes to one release', () => {
    expect(deploy).toMatch(/deploy\/activate\.sh/)
    const activate = read('deploy/activate.sh')
    expect(activate).toContain('relay-releases')
    expect(activate).toContain('mindepth 1')
    expect(activate).toContain('deploy-status.json')
  })

  it('the app exposes deploy status for the progress banner', () => {
    expect(read('src/app/api/deploy-status/route.ts')).toContain('deploy-status.json')
    const banner = read('src/components/deploy-status-banner.tsx')
    expect(banner).toContain('/api/deploy-status')
    expect(banner).toContain('deploy-progress')
  })

  it('CI still runs on push and pull_request', () => {
    expect(ci).toMatch(/^\s*push:\s*$/m)
    expect(ci).toMatch(/^\s*pull_request:\s*$/m)
  })
})
