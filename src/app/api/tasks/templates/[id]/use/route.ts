import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { instantiateTemplate } from '@/lib/tasks/assignment'
import { toUnifiedTaskFromAssigned } from '@/lib/tasks/map-unified-task'

export const dynamic = 'force-dynamic'

/** Instantiate a template now: recurring templates materialize today's work. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => ({}))
  const assigneeRepIds = Array.isArray(body.assigneeRepIds)
    ? body.assigneeRepIds.filter((v: unknown): v is string => typeof v === 'string')
    : undefined
  const businessDate = typeof body.businessDate === 'string' ? body.businessDate : undefined

  const store = await createScoutStore()
  try {
    const rows = await instantiateTemplate(store.getSupabaseClient(), auth, id, {
      assigneeRepIds,
      businessDate,
    })
    return NextResponse.json({ tasks: rows.map((row) => toUnifiedTaskFromAssigned(row)) }, { status: 201 })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to use template'
    const status = /only managers|outside your team|not found|required/i.test(message) ? 403 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
