import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { copyTaskTemplate } from '@/lib/tasks/template-copy'

export const dynamic = 'force-dynamic'

/**
 * Copy a channel task template to another profile.
 * POST { targetProfileId } → the new template shape. Generated tasks untouched.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => ({}))
  const targetProfileId = typeof body?.targetProfileId === 'string' ? body.targetProfileId.trim() : ''
  if (!targetProfileId) {
    return NextResponse.json({ error: 'targetProfileId is required.' }, { status: 400 })
  }

  const store = await createScoutStore()
  try {
    const template = await copyTaskTemplate(store.getSupabaseClient(), auth, id, targetProfileId)
    return NextResponse.json({ template }, { status: 201 })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to copy template'
    const status = /only managers|outside your team|not found|required/i.test(message) ? 403 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
