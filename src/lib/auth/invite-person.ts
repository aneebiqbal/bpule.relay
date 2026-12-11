import type { OrganizationRole } from './organization'
import { createPendingInvitation } from './pending-invitations'
import { nameFromEmail, isInviteEmail } from './invitations'
import { createServiceSupabase } from '@/lib/supabase/service'
import { getAuthProvider } from '@/lib/auth/provider'

export interface InvitePersonInput {
  email: string
  role: OrganizationRole
  name?: string
  organizationId: string
  invitedBy: string
}

export type InvitePersonResult =
  | { ok: true; email: string; role: OrganizationRole }
  | { ok: false; status: number; error: string }

/**
 * The one invite writer. Every entry point (Team → People, Admin → People)
 * authorizes its caller and then calls this, so the invitation row, the auth
 * account and the rollback behaviour live in exactly one place.
 *
 * Server-only: it reaches the service Supabase client and the auth provider.
 */
export async function invitePerson(input: InvitePersonInput): Promise<InvitePersonResult> {
  const email = input.email.trim().toLowerCase()
  if (!isInviteEmail(email)) return { ok: false, status: 400, error: 'Enter a valid email address.' }

  // A random password the invitee never sees; they replace it on first login
  // through the password-reset flow.
  const tempPassword = crypto.randomUUID() + crypto.randomUUID()
  const service = createServiceSupabase()

  await createPendingInvitation(service, {
    email,
    organizationId: input.organizationId,
    role: input.role,
    invitedBy: input.invitedBy,
  })

  const created = await (await getAuthProvider()).createUser({
    email,
    password: tempPassword,
    name: input.name?.trim() || nameFromEmail(email),
  })
  if (!created.userId) {
    // Never leave an invitation for an account that was not created.
    await service.from('pending_invitations').delete().eq('email', email)
    const already = /already|exists|registered|duplicate/i.test(created.error?.message ?? '')
    return {
      ok: false,
      status: already ? 409 : 500,
      error: already ? 'That email already has an account.' : 'The invitation could not be created.',
    }
  }
  return { ok: true, email, role: input.role }
}
