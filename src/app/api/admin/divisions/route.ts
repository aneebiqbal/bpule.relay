import { NextResponse } from 'next/server'
import { getAuthContext, can } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { createDivision, listDivisions } from '@/lib/divisions/service'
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

export async function GET() {
  const auth = await requireManager()
  if (auth.error) return auth.error
  try {
    return NextResponse.json({ divisions: await listDivisions(auth.client, auth.ctx.orgId) })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Failed to load divisions.', 'admin/divisions')
  }
}

export async function POST(request: Request) {
  const auth = await requireManager()
  if (auth.error) return auth.error
  const body = (await request.json().catch(() => null)) as { name?: unknown } | null
  if (typeof body?.name !== 'string' || !body.name.trim()) {
    return NextResponse.json({ error: 'name is required.' }, { status: 400 })
  }
  try {
    return NextResponse.json({ division: await createDivision(auth.client, auth.ctx.orgId, body.name) }, { status: 201 })
  } catch (error) {
    return safeErrorResponse(error, 400, 'Failed to create division.', 'admin/divisions')
  }
}
