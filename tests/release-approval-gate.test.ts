/**
 * Production deploy pipeline.
 *
 * A merge to `main` deploys itself, but only after the CI workflow has finished
 * successfully for that push. The deploy workflow never triggers on a raw push,
 * so nothing reaches production ahead of CI. Manual dispatch ("I APPROVE")
 * remains for rollbacks and pinned-SHA deploys. CI still runs on push/PR.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8')

describe('production deploy pipeline', () => {
  const deploy = read('.github/workflows/deploy.yml')
  const ci = read('.github/workflows/ci.yml')

  it('deploy never triggers on a raw push — only after CI, or by manual dispatch', () => {
    expect(deploy).not.toMatch(/^\s*push:\s*$/m)
    expect(deploy).not.toMatch(/^\s*pull_request:\s*$/m)
    expect(deploy).toMatch(/^\s*workflow_dispatch:\s*$/m)
    expect(deploy).toMatch(/^\s*workflow_run:\s*$/m)
    expect(deploy).toMatch(/workflows:\s*\[CI\]/)
  })

  it('the automatic path requires a successful CI run for a push to main', () => {
    expect(deploy).toMatch(/github\.event\.workflow_run\.conclusion == 'success'/)
    expect(deploy).toMatch(/github\.event\.workflow_run\.event == 'push'/)
    expect(deploy).toMatch(/github\.event\.workflow_run\.head_branch == 'main'/)
    // It releases the commit CI certified, not whatever main has moved to since.
    expect(deploy).toMatch(/github\.event\.workflow_run\.head_sha/)
    // The release-gate certification still runs on every path.
    expect(deploy).toMatch(/release-gate-certification\.mjs/)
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

  it('CI runs at least privilege and never with an escalating trigger', () => {
    expect(ci).toMatch(/^\s*permissions:\s*$/m)
    expect(ci).toMatch(/contents:\s*read/)
    // Read-only scopes only, and the only triggers are push and pull_request —
    // a PR-target trigger would run untrusted code with repository secrets.
    expect(ci).not.toMatch(/id-token:\s*write/)
    expect(ci).not.toMatch(/contents:\s*write/)
    const onBlock = ci.split(/^on:\s*$/m)[1]?.split(/^\S/m)[0] ?? ''
    const triggers = [...onBlock.matchAll(/^ {2}([A-Za-z_][\w-]*):/gm)].map((match) => match[1])
    expect(triggers).toEqual(['push', 'pull_request'])
    expect(deploy).not.toMatch(/pull_request_target/)
  })

  it('deploy declares least privilege too', () => {
    expect(deploy).toMatch(/^\s*permissions:\s*$/m)
    expect(deploy).toMatch(/contents:\s*read/)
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
