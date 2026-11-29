import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { getAuthContext, can } from '@/lib/auth/organization'

/**
 * Archive / unarchive a profile channel (admin only).
 *
 * Archiving retires the channel and its identities without erasing history;
 * unarchiving brings both back. The hard delete lives on DELETE
 * /api/profiles/[id] and is only used when a channel has no history at all.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  const authCtx = await getAuthContext()
  if (!authCtx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!can(authCtx, 'MANAGE_REVENUE_IDENTITIES')) {
    return NextResponse.json({ error: 'Not authorized. Ask an admin to manage this profile.' }, { status: 403 })
  }

  const body = (await request.json().catch(() => null)) as { action?: string } | null
  if (body?.action !== 'archive' && body?.action !== 'unarchive') {
    return NextResponse.json({ error: 'action must be "archive" or "unarchive".' }, { status: 400 })
  }

  const store = await createScoutStore()
  const client = store.getSupabaseClient()
  const { data: profileRow } = await client
    .from('profiles')
    .select('id')
    .eq('id', id)
    .eq('organization_id', authCtx.orgId)
    .maybeSingle()
  if (!profileRow) return NextResponse.json({ error: 'Profile not found.' }, { status: 404 })

  if (body.action === 'archive') await store.archiveProfileAdmin(id)
  else await store.unarchiveProfileAdmin(id)

  return NextResponse.json({ ok: true, action: body.action })
}
