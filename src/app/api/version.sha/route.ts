import { NextResponse } from 'next/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * The deployed commit as a bare string, for release-gate checks that compare
 * `/api/version.sha` with the intended SHA. `null` when the build carried no
 * identity. Nothing here is a secret.
 */
export function GET() {
  const sha = process.env.RELAY_GIT_SHA ?? process.env.GIT_COMMIT_SHA ?? null
  return new NextResponse(sha, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}
