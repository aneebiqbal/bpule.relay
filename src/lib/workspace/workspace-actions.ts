import { normalizeChannel } from '@/lib/profiles/channel'

/**
 * Workspace execution actions — one canonical mapping from a channel to the
 * existing domain workflow that does the work.
 *
 * The workspace is a shell, not a second implementation: every action deep
 * links into the surface that already owns that execution (Upwork queue, Email
 * workspace, discovery feed, task recorder). A custom channel falls back to the
 * configurable Record work form rather than an empty page.
 */

export interface WorkspaceAction {
  id: string
  label: string
  href: string
  /** What the rep gets when they open it. */
  hint: string
  /** The primary action for the channel is rendered first. */
  primary?: boolean
}

export function workspaceActions(input: {
  channel: string
  channelId?: string | null
  identityId: string
  profileId?: string | null
  canManage?: boolean
}): WorkspaceAction[] {
  const channel = normalizeChannel(input.channelId ?? input.channel)
  const actions: WorkspaceAction[] = []

  if (channel === 'upwork') {
    actions.push({
      id: 'upwork-fresh',
      label: 'Fresh jobs',
      href: '/upwork',
      hint: 'Rapid queue with posting age and the application cutoff.',
      primary: true,
    })
    actions.push({
      id: 'upwork-opportunities',
      label: 'Opportunities',
      href: '/upwork/opportunities',
      hint: 'Prepared work and Proposal Studio.',
    })
  } else if (channel === 'email') {
    actions.push({
      id: 'email-workspace',
      label: 'Email workspace',
      href: '/revenue/email',
      hint: 'Discover contacts, compose and record confirmed sends.',
      primary: true,
    })
  } else if (channel === 'linkedin') {
    actions.push({
      id: 'linkedin-profiles',
      label: 'Profiles',
      href: '/team/profiles',
      hint: 'Extract and maintain the professional profile.',
      primary: true,
    })
  } else if (channel === 'direct_apply' || channel === 'easy_apply') {
    actions.push({
      id: 'jobs-latest',
      label: 'Discover jobs',
      href: '/jobs?view=latest',
      hint: 'Fresh vacancies from every permitted source.',
      primary: true,
    })
    actions.push({
      id: 'jobs-shortlist',
      label: 'Ready Today',
      href: '/jobs?view=shortlist',
      hint: 'Recommended roles already matched to this profile.',
    })
  } else {
    actions.push({
      id: 'record-work',
      label: 'Record work',
      href: '/tasks',
      hint: 'The configurable activity and record-work form for this channel.',
      primary: true,
    })
  }

  actions.push({
    id: 'activity',
    label: 'Activity history',
    href: `/reports/activity?profile=${encodeURIComponent(input.identityId)}`,
    hint: 'Every recorded operational event on this channel.',
  })

  if (input.profileId) {
    actions.push({
      id: 'profile-360',
      label: 'Profile 360',
      href: `/team/profiles/${input.profileId}`,
      hint: 'The canonical professional dossier for this channel.',
    })
  }

  return actions
}
