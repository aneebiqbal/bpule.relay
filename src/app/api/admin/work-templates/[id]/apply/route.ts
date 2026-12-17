import { NextResponse } from 'next/server'
import { getAuthContext, can } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { applyWorkTemplate } from '@/lib/operations/work-templates'

export const dynamic = 'force-dynamic'

/**
 * Apply a template to one or more accounts. Each target is one canonical Work
 * Setup save, so repeating the same request does not duplicate requirements.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!can(ctx, 'MANAGE_TEAM_TARGETS') && !can(ctx, 'MANAGE_REVENUE_IDENTITIES')) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }
  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  try {
    const result = await applyWorkTemplate(await createServerSupabase(), ctx, id, {
      targets: body.targets,
      lanes: body.lanes,
    })
    return NextResponse.json(result, { status: result.ok ? 201 : 207 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to apply the template'
    const status = /only managers|not found|required|needs|must|archived|choose/i.test(message) ? 400 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
