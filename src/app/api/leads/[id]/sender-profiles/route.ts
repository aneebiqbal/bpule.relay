import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { safeErrorResponse } from '@/lib/errors'
import { resolveConversationAuthz } from '@/lib/operations/conversation-authz'
import type { Profile } from '@/lib/domain/types'

export const maxDuration = 30

function profileName(profile: Profile): string {
  return profile.displayName ?? profile.fullName ?? profile.label ?? 'Your profile'
}

/**
 * The sending identities this rep may use for one lead, and which one the lead
 * currently sends from. The composer offers exactly this list — never a profile
 * the rep cannot operate.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  let store
  try {
    store = await createScoutStore()
  } catch {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  }
  try {
    const authz = await resolveConversationAuthz(store.getSupabaseClient())
    if (!authz) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
    const [lead, profiles] = await Promise.all([
      store.getLead(id, authz),
      store.listMyWorkableProfiles(),
    ])
    if (!lead) return NextResponse.json({ error: 'Lead not found.' }, { status: 404 })
    const options = profiles.map((profile) => ({ id: profile.id, name: profileName(profile) }))
    return NextResponse.json({ options, selectedId: lead.senderProfileId ?? null })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Could not load sending profiles.', 'leads/sender-profiles')
  }
}

/** Set the lead's sending identity. The id must be one the rep can operate. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  let body: { senderProfileId?: string | null }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
  }
  let store
  try {
    store = await createScoutStore()
  } catch {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  }
  try {
    const authz = await resolveConversationAuthz(store.getSupabaseClient())
    if (!authz) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
    const [lead, profiles] = await Promise.all([
      store.getLead(id, authz),
      store.listMyWorkableProfiles(),
    ])
    if (!lead) return NextResponse.json({ error: 'Lead not found.' }, { status: 404 })
    const senderProfileId = body.senderProfileId ?? null
    if (senderProfileId && !profiles.some((profile) => profile.id === senderProfileId)) {
      return NextResponse.json({ error: 'That profile is not one you can send from.' }, { status: 403 })
    }
    await store.updateLeadSenderProfile(id, senderProfileId)
    return NextResponse.json({ ok: true, selectedId: senderProfileId })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Could not update the sending profile.', 'leads/sender-profiles')
  }
}
