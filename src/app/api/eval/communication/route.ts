import { NextResponse } from 'next/server'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createScoutStore } from '@/lib/store'
import { runCommunicationBenchmark } from '@/lib/ai/eval'
import type { CommunicationBenchmarkCase } from '@/lib/relay/message-forge'

/**
 * Deterministic communication-quality benchmark. Reads the approved fixture and
 * runs the same gate production uses — no model call, no database writes.
 * GET returns the scored result; non-zero `identityOrPermissionFalsePositives`
 * or any `mismatches` entry means the gate regressed.
 */
export async function GET() {
  try {
    await createScoutStore()
  } catch {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  }

  try {
    const file = path.resolve(process.cwd(), 'tests/fixtures/v11-communication-cases.json')
    const fixture = JSON.parse(readFileSync(file, 'utf8')) as {
      version: string
      cases: CommunicationBenchmarkCase[]
    }
    const result = runCommunicationBenchmark(fixture.cases, fixture.version)
    return NextResponse.json(result)
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Communication benchmark failed.' },
      { status: 500 },
    )
  }
}
