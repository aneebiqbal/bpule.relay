import { NextResponse } from 'next/server'
import { readFileSync } from 'node:fs'

export const dynamic = 'force-dynamic'

/**
 * Deploy status for the whole app to poll.
 *
 * The VPS deploy script writes a small JSON file at a fixed path; this route
 * exposes it. When the file is absent (local dev, or before the first deploy)
 * the app reports `idle` and the banner stays hidden. It never invents a
 * progress state.
 */
export async function GET() {
  const path = process.env.RELAY_DEPLOY_STATUS_PATH ?? '/home/deploy/apps/deploy-status.json'
  try {
    const raw = readFileSync(path, 'utf8')
    const parsed = JSON.parse(raw)
    return NextResponse.json({
      state: typeof parsed.state === 'string' ? parsed.state : 'idle',
      sha: typeof parsed.sha === 'string' ? parsed.sha : null,
      startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : null,
      finishedAt: typeof parsed.finishedAt === 'string' ? parsed.finishedAt : null,
      error: typeof parsed.error === 'string' ? parsed.error : null,
    })
  } catch {
    return NextResponse.json({ state: 'idle', sha: null, startedAt: null, finishedAt: null, error: null })
  }
}
