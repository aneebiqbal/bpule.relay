import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { materializeRecurringTasks } from '@/lib/tasks/assignment'

export const dynamic = 'force-dynamic'

/**
 * Materialize today's recurring occurrences. Safe to call repeatedly: the
 * stable `<template>:<date>:<rep>` key plus a unique index makes a second run
 * a no-op, so a cron, a page load and a manual refresh can all call it.
 */
export async function POST(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!auth.isManager && !auth.isAdmin && !auth.isOwner) {
    return NextResponse.json({ error: 'Manager access required.' }, { status: 403 })
  }

  const body = await request.json().catch(() => ({}))
  const businessDate = typeof body.businessDate === 'string' ? body.businessDate : undefined

  const store = await createScoutStore()
  try {
    const result = await materializeRecurringTasks(store.getSupabaseClient(), auth, businessDate)
    return NextResponse.json(result)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to generate recurring tasks'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
