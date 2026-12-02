/**
 * Deploy rollback — behavioural test on a disposable filesystem.
 *
 * `deploy/activate.sh` switches `relay-current` to the new release *before* it
 * health-checks. If the health check failed, the script used to exit with the
 * broken release live and no way back. These tests drive the real script with
 * stub `pm2` / `curl` / `node` binaries and assert the previous release is
 * restored.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const REPO = process.cwd()
const ACTIVATE = path.join(REPO, 'deploy', 'activate.sh')
const PREV = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const NEXT = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'

let sandbox: string
let base: string
let bins: string
let pm2Log: string

beforeEach(() => {
  sandbox = mkdtempSync(path.join(tmpdir(), 'relay-deploy-'))
  base = path.join(sandbox, 'apps')
  bins = path.join(sandbox, 'bin')
  pm2Log = path.join(sandbox, 'pm2.log')
  mkdirSync(path.join(base, 'relay'), { recursive: true })
  mkdirSync(path.join(base, 'relay-releases', PREV), { recursive: true })
  mkdirSync(path.join(base, 'relay-releases', NEXT), { recursive: true })
  mkdirSync(bins, { recursive: true })

  // The live release the deploy starts from.
  symlinkSync(path.join(base, 'relay-releases', PREV), path.join(base, 'relay-current'), 'dir')

  // The app source directory the script links .env.production from.
  writeFileSync(path.join(base, 'relay', '.env.production'), 'DATABASE_URL=disposable\n')
  writeFileSync(path.join(base, 'relay-releases', PREV, 'server.js'), '// previous\n')
  writeFileSync(path.join(base, 'relay-releases', NEXT, 'server.js'), '// next\n')

  // pm2 stub: record what was started.
  writeFileSync(
    path.join(bins, 'pm2'),
    `#!/bin/bash\nif [ "$1" = "start" ]; then echo "start $*" >> "${pm2Log}"; exit 0; fi\nexit 0\n`,
    { mode: 0o755 },
  )
  // node stub: write_status calls `node -e ...` and interpolates the result as
  // a JSON string; emit the last argument JSON-quoted.
  writeFileSync(
    path.join(bins, 'node'),
    '#!/bin/bash\nlast="${@: -1}"\nprintf \'"%s"\' "$last"\n',
    { mode: 0o755 },
  )
  // sleep stub: the health loops are 30 × 2s; the sandbox must not actually wait.
  writeFileSync(path.join(bins, 'sleep'), '#!/bin/bash\nexit 0\n', { mode: 0o755 })
  // sudo stub: no passwordless sudo in the sandbox.
  writeFileSync(path.join(bins, 'sudo'), '#!/bin/bash\nexit 1\n', { mode: 0o755 })
  // date stub: macOS `date` has no `-Is`; the VPS is GNU. Emit the same shape.
  writeFileSync(
    path.join(bins, 'date'),
    '#!/bin/bash\necho "2026-12-03T00:00:00+00:00"\n',
    { mode: 0o755 },
  )
  // mv stub: emulate GNU `mv -T` (BSD mv has no -T, and would otherwise move
  // the source *into* the destination directory the symlink points at).
  const mvStub = [
    '#!/bin/bash',
    'normal=0',
    'args=()',
    'for a in "$@"; do',
    '  case "$a" in -*T*) normal=1; a="${a//T/}" ;; esac',
    '  [ -n "$a" ] && [ "$a" != "-" ] && args+=("$a")',
    'done',
    'if [ "$normal" = "1" ] && [ "${#args[@]}" -ge 2 ]; then',
    '  dst="${args[${#args[@]}-1]}"',
    '  rm -f "$dst"',
    'fi',
    'exec /bin/mv "${args[@]}"',
    '',
  ].join('\n')
  writeFileSync(path.join(bins, 'mv'), mvStub, { mode: 0o755 })
  // curl stub: healthy only while the PREVIOUS release is live.
  writeFileSync(
    path.join(bins, 'curl'),
    `#!/bin/bash\nlive="$(readlink -f "${base}/relay-current" 2>/dev/null || true)"\n`
      + `if [ "$live" = "${base}/relay-releases/${PREV}" ]; then exit 0; fi\nexit 1\n`,
    { mode: 0o755 },
  )
})

afterEach(() => {
  rmSync(sandbox, { recursive: true, force: true })
})

function runActivate(): { status: number; stdout: string } {
  try {
    const stdout = execFileSync('bash', [ACTIVATE, NEXT], {
      env: {
        ...process.env,
        PATH: `${bins}:${process.env.PATH}`,
        RELAY_DEPLOY_BASE: base,
        RELAY_SKIP_MIGRATIONS: '1',
      },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { status: 0, stdout }
  } catch (error) {
    const err = error as { status?: number; stdout?: string; stderr?: string }
    return { status: err.status ?? 1, stdout: `${err.stdout ?? ''}\n${err.stderr ?? ''}` }
  }
}

describe('deploy rollback', () => {
  it('restores the previously live release when the new release fails its health check', () => {
    const { status, stdout } = runActivate()

    expect(status).not.toBe(0)
    expect(stdout).toContain('rolling back')
    // The whole point: production is left serving the release it served before.
    const resolved = (p: string) => execFileSync('readlink', ['-f', p], { encoding: 'utf8' }).trim()
    expect(resolved(path.join(base, 'relay-current')))
      .toBe(resolved(path.join(base, 'relay-releases', PREV)))
    // The status file says failed, so the in-app banner is accurate.
    const statusFile = JSON.parse(readFileSync(path.join(base, 'deploy-status.json'), 'utf8')) as { state: string }
    expect(statusFile.state).toBe('failed')
  })

  it('keeps the previous release directory so the rollback target survives', () => {
    runActivate()
    expect(existsSync(path.join(base, 'relay-releases', PREV))).toBe(true)
  })
})
