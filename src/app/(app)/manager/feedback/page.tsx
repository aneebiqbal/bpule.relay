import { redirect } from 'next/navigation'

export const dynamic = 'force-dynamic'

/**
 * The manager communication audit moved to Team → Quality, which adds the
 * organization-wide message directory, review actions, coaching and approved
 * learning. This route stays as a compatibility redirect.
 */
export default function ManagerFeedbackRedirect() {
  redirect('/team/quality')
}
