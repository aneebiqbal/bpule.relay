import { NextResponse } from 'next/server'
import { getAuthContext, can } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { safeErrorResponse } from '@/lib/errors'
import { createWorkTemplate, listWorkTemplates } from '@/lib/operations/work-templates'

export const dynamic = 'force-dynamic'

async function requireTemplateManager() {
  const ctx = await getAuthContext()
  if (!ctx) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  if (!can(ctx, 'MANAGE_TEAM_TARGETS') && !can(ctx, 'MANAGE_REVENUE_IDENTITIES')) {
    return { error: NextResponse.json({ error: 'Not authorized.' }, { status: 403 }) }
  }
  return { ctx, supabase: await createServerSupabase() }
}

export async function GET() {
  const auth = await requireTemplateManager()
  if (auth.error) return auth.error
  try {
    return NextResponse.json({ templates: await listWorkTemplates(auth.supabase, auth.ctx) })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Failed to load work templates.', 'admin/work-templates')
  }
}

export async function POST(request: Request) {
  const auth = await requireTemplateManager()
  if (auth.error) return auth.error
  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  try {
    const template = await createWorkTemplate(auth.supabase, auth.ctx, {
      name: body.name,
      description: body.description,
      channelId: body.channelId,
      lanes: body.lanes,
    })
    return NextResponse.json({ template }, { status: 201 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to create the template'
    const status = /only managers|not found|required|needs|must|already exists/i.test(message) ? 400 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
