import { NextResponse } from 'next/server'
import { getAuthContext, can } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { safeErrorResponse } from '@/lib/errors'
import { updateWorkTemplate } from '@/lib/operations/work-templates'

export const dynamic = 'force-dynamic'

async function requireTemplateManager() {
  const ctx = await getAuthContext()
  if (!ctx) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  if (!can(ctx, 'MANAGE_TEAM_TARGETS') && !can(ctx, 'MANAGE_REVENUE_IDENTITIES')) {
    return { error: NextResponse.json({ error: 'Not authorized.' }, { status: 403 }) }
  }
  return { ctx, supabase: await createServerSupabase() }
}

/** Edit a template's shape. Requirements already applied are never rewritten. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireTemplateManager()
  if (auth.error) return auth.error
  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  try {
    const template = await updateWorkTemplate(auth.supabase, auth.ctx, id, {
      name: body.name,
      description: body.description,
      channelId: body.channelId,
      lanes: body.lanes,
      archived: body.archived,
    })
    return NextResponse.json({ template })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to update the template'
    const status = /only managers|not found|required|needs|must|already exists/i.test(message) ? 400 : 500
    return NextResponse.json({ error: message }, { status })
  }
}

/** Archive (or restore) a template. Archived templates cannot be applied. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireTemplateManager()
  if (auth.error) return auth.error
  const restore = new URL(request.url).searchParams.get('restore') === '1'
  try {
    const template = await updateWorkTemplate(auth.supabase, auth.ctx, id, { archived: !restore })
    return NextResponse.json({ template })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Failed to archive the template.', 'admin/work-templates')
  }
}
