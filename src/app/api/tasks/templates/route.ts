import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { createTaskTemplate, listTaskTemplates } from '@/lib/tasks/assignment'

export const dynamic = 'force-dynamic'

/** Reusable daily templates for the Work tab. */
export async function GET() {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const store = await createScoutStore()
  try {
    const templates = await listTaskTemplates(store.getSupabaseClient(), auth)
    return NextResponse.json({ templates })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load templates'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

export async function POST(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => ({}))
  const store = await createScoutStore()
  try {
    const template = await createTaskTemplate(store.getSupabaseClient(), auth, body)
    return NextResponse.json({ template }, { status: 201 })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to create template'
    const status = /only managers|outside your team|not found|required/i.test(message) ? 403 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
