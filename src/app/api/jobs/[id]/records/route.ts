import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { safeErrorResponse } from '@/lib/errors'
import {
  createApplicationRecord,
  listApplicationRecords,
  type ApplicationContractKind,
  type ApplicationOutcomeType,
  type ApplicationRecordKind,
} from '@/lib/job-discovery/application-records'

export const dynamic = 'force-dynamic'

async function requireSignedIn() {
  const auth = await getAuthContext().catch(() => null)
  if (!auth) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }), store: null }
  const store = await createScoutStore().catch(() => null)
  if (!store) return { error: NextResponse.json({ error: 'Store unavailable.' }, { status: 500 }), store: null }
  return { auth, store, error: null as NextResponse | null }
}

/** Every reply / interview / outcome recorded against this job. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await requireSignedIn()
  if (ctx.error) return ctx.error
  try {
    const records = await listApplicationRecords(ctx.store!.getSupabaseClient(), ctx.auth!, id)
    return NextResponse.json({ records })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Failed to load application records.', 'jobs/records')
  }
}

/** Record a reply, an interview or an outcome. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await requireSignedIn()
  if (ctx.error) return ctx.error
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  try {
    const record = await createApplicationRecord(ctx.store!.getSupabaseClient(), ctx.auth!, id, {
      applicationId: typeof body.applicationId === 'string' ? body.applicationId : '',
      kind: body.kind as ApplicationRecordKind,
      note: typeof body.note === 'string' ? body.note : '',
      occurredAt: typeof body.occurredAt === 'string' ? body.occurredAt : undefined,
      outcomeType: body.outcomeType as ApplicationOutcomeType,
      contractKind: body.contractKind as ApplicationContractKind,
      valueAmount: typeof body.valueAmount === 'number' ? body.valueAmount : null,
      valueCurrency: typeof body.valueCurrency === 'string' ? body.valueCurrency : null,
    })
    return NextResponse.json({ record }, { status: 201 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to record this update'
    const status = /not found|required|declare|must|unknown|own application/i.test(message) ? 400 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
