import { NextResponse } from 'next/server'
import { getAuthContext, can } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { duplicateWorkTemplate } from '@/lib/operations/work-templates'

export const dynamic = 'force-dynamic'

/** Copy a template's shape. Applied requirements are never copied. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!can(ctx, 'MANAGE_TEAM_TARGETS') && !can(ctx, 'MANAGE_REVENUE_IDENTITIES')) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }
  try {
    const template = await duplicateWorkTemplate(await createServerSupabase(), ctx, id)
    return NextResponse.json({ template }, { status: 201 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to duplicate the template'
    const status = /only managers|not found/i.test(message) ? 400 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
