import { NextResponse } from 'next/server'
import { getAuthContext, can } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { archiveDivision, renameDivision } from '@/lib/divisions/service'
import { safeErrorResponse } from '@/lib/errors'

export const dynamic = 'force-dynamic'

async function requireManager() {
  const ctx = await getAuthContext()
  if (!ctx) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  if (!can(ctx, 'MANAGE_ORG_SETTINGS') && !can(ctx, 'MANAGE_TEAM_MEMBERS')) {
    return { error: NextResponse.json({ error: 'Not authorized.' }, { status: 403 }) }
  }
  return { ctx, client: await createServerSupabase() }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireManager()
  if (auth.error) return auth.error
  const { id } = await params
  const body = (await request.json().catch(() => null)) as { name?: unknown } | null
  if (typeof body?.name !== 'string' || !body.name.trim()) {
    return NextResponse.json({ error: 'name is required.' }, { status: 400 })
  }
  try {
    await renameDivision(auth.client, auth.ctx.orgId, id, body.name)
    return NextResponse.json({ ok: true })
  } catch (error) {
    return safeErrorResponse(error, 400, 'Failed to rename division.', 'admin/divisions/[id]')
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireManager()
  if (auth.error) return auth.error
  const { id } = await params
  try {
    await archiveDivision(auth.client, auth.ctx.orgId, id)
    return NextResponse.json({ ok: true, archived: true })
  } catch (error) {
    return safeErrorResponse(error, 400, 'Failed to archive division.', 'admin/divisions/[id]')
  }
}
