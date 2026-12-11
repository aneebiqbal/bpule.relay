import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { invitePerson } from '@/lib/auth/invite-person'
import { INVITABLE_ROLES, isInviteEmail } from '@/lib/auth/invitations'
import type { OrganizationRole } from '@/lib/auth/organization'

/**
 * POST /api/admin/invitations — invite one person into the caller's workspace.
 *
 * Invite-only is the product contract: this is the only way a new account is
 * created. The invitation is stored in Relay's `pending_invitations`, and the
 * auth account is created with a generated password the invitee never sees —
 * they set their own through the existing password-reset flow. That keeps the
 * invite working on both auth providers without depending on vendor metadata.
 */
export async function POST(request: Request) {
  const ctx = await getAuthContext()
  if (!ctx) {
    return NextResponse.json({ code: 'UNAUTHENTICATED', error: 'Sign in first.' }, { status: 401 })
  }
  if (!ctx.isAdmin) {
    return NextResponse.json({ code: 'FORBIDDEN', error: 'Only an owner or admin can invite people.' }, { status: 403 })
  }

  let body: { email?: unknown; role?: unknown; name?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ code: 'INVALID_REQUEST', error: 'Invalid request.' }, { status: 400 })
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  if (!isInviteEmail(email)) {
    return NextResponse.json({ code: 'INVALID_EMAIL', error: 'Enter a valid email address.' }, { status: 400 })
  }

  const role: OrganizationRole = typeof body.role === 'string' && (INVITABLE_ROLES as readonly string[]).includes(body.role)
    ? (body.role as OrganizationRole)
    : 'MEMBER'

  // Only an owner may create another owner.
  if (role === 'OWNER' && !ctx.isOwner) {
    return NextResponse.json({ code: 'FORBIDDEN', error: 'Only an owner can invite another owner.' }, { status: 403 })
  }

  const result = await invitePerson({
    email,
    role,
    name: typeof body.name === 'string' ? body.name : undefined,
    organizationId: ctx.orgId,
    invitedBy: ctx.repId,
  })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json({ ok: true, email: result.email, role: result.role })
}
