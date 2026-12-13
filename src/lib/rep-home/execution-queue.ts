import type { RepWorkspaceData } from './rep-workspace-data'
import type { DailyAction } from '@/lib/daily-actions/types'

/**
 * The one-sentence answer to "what should I do now".
 *
 * The ranked list below this brief is the queue; the brief names the profile to
 * operate, the client who needs attention, the outstanding assigned work and
 * the training expectation, so the rep never has to infer them from rows. Every
 * value is read from canonical fields already on `RepWorkspaceData` — no new
 * authority, no second count.
 */
export interface QueueAnswer {
  profile: { name: string; channel: string; remaining: number; href: string } | null
  client: { subject: string; href: string } | null
  assigned: { open: number; overdue: number }
  trainingDay: number | null
  hint: string
}

export function deriveQueueAnswer(input: {
  data: RepWorkspaceData
  actions: DailyAction[]
  assignedOpen: number
  assignedOverdue: number
}): QueueAnswer {
  const { data, actions, assignedOpen, assignedOverdue } = input

  // The profile with the most remaining work is the one to operate; a tie is
  // broken by name so the answer never depends on input order.
  const profile =
    (data.profilesToday ?? [])
      .filter((row) => row.remaining > 0)
      .sort((a, b) => b.remaining - a.remaining || a.name.localeCompare(b.name))[0] ?? null
  const profileAnswer = profile
    ? {
        name: profile.name,
        channel: profile.channels[0] ?? 'channel',
        remaining: profile.remaining,
        href: profile.identityIds[0] ? `/workspace/${profile.identityIds[0]}` : '/dashboard',
      }
    : null

  const clientAction = actions.find((action) => action.type === 'INBOX_REPLY') ?? null
  const client = clientAction
    ? { subject: clientAction.subject, href: clientAction.destination }
    : null

  const trainingDay = data.v9?.trainingDay ?? null

  const parts: string[] = []
  parts.push(
    profileAnswer
      ? `Operate ${profileAnswer.name} · ${profileAnswer.remaining} left`
      : 'No profile target due',
  )
  parts.push(client ? `Next: ${client.subject}` : 'No client waiting')
  parts.push(
    assignedOpen > 0
      ? `${assignedOpen} assigned open${assignedOverdue > 0 ? ` · ${assignedOverdue} overdue` : ''}`
      : 'No assigned work open',
  )
  parts.push(trainingDay != null ? `Training day ${trainingDay}` : 'Training on track')

  return {
    profile: profileAnswer,
    client,
    assigned: { open: assignedOpen, overdue: assignedOverdue },
    trainingDay,
    hint: parts.join('  ·  '),
  }
}
