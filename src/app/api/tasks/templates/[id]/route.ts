import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { updateTaskTemplate, type TaskTemplateInput } from '@/lib/tasks/assignment'

export const dynamic = 'force-dynamic'

/** Edit a template's shape. Already-generated tasks are untouched. */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => ({}))
  const patch = (body.patch ?? body) as Partial<TaskTemplateInput> & { active?: boolean }
  const store = await createScoutStore()
  try {
    const template = await updateTaskTemplate(store.getSupabaseClient(), auth, id, patch)
    return NextResponse.json({ template })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to update template'
    const status = /only managers|outside your team|not found/i.test(message) ? 403 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
