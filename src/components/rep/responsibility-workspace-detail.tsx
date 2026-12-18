'use client'

import { use } from 'react'
import Link from 'next/link'
import { ArrowLeft, ChevronRight, ExternalLink } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { DailyJobs, jobsFromTargets } from '@/components/rep/daily-jobs'
import { isOrgWorkingDay, type OperatingPolicy } from '@/lib/org-clock'
import { normalizeExternalUrl } from '@/lib/profiles/display'
import { ChannelLogo } from '@/components/ui/channel-logo'
import { ChannelBadge } from '@/components/ui/channel-badge'
import { V4Panel, V4PanelHeader } from '@/components/v4/primitives'
import type { WorkspaceAction } from '@/lib/workspace/workspace-actions'

interface TargetView {
  targetId: string
  activityType: string
  targetCount: number
  personalTargetCount?: number
  completedCount: number
  remaining: number
  status: string
}

function relativeTime(iso: string): string {
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return '—'
  const minutes = Math.max(0, Math.floor((Date.now() - then) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return days === 1 ? '1d ago' : `${days}d ago`
}

interface WorkspaceTaskView {
  id: string
  title: string
  kind: string
  status: string
  priority: string
  dueAt: string | null
  href: string
}

interface WorkspaceActivityView {
  id: string
  at: string
  event: string
  category: string
  result: string | null
  href: string | null
}

interface WorkspaceDetailData {
  identity: {
    id: string
    identityName: string
    title: string | null
    channel: string
    channelId?: string | null
    positioning: string | null
    skills: string[]
    expertise: string[]
    industries: string[]
    technologies: string[]
    allowedFirstPersonClaims: string[]
    profileId: string | null
    profileUrl: string | null
  }
  targets: TargetView[]
  leads: Array<{
    id: string
    company: string
    contactName: string | null
    status: string
    createdAt: string
  }>
  leadCounts: Record<string, number>
  tasks: WorkspaceTaskView[]
  activity: WorkspaceActivityView[]
  actions: WorkspaceAction[]
  today: string
  policy: OperatingPolicy
}

export function ResponsibilityWorkspaceDetail({
  dataPromise,
}: {
  dataPromise: Promise<WorkspaceDetailData>
}) {
  const data = use(dataPromise)
  const { identity, targets, leads, leadCounts, tasks, activity, actions, policy, today } = data

  // The organization's configured working days, never a hard-coded weekend.
  const workingDay = isOrgWorkingDay(policy, today)
  const leadOrder = ['replied', 'followed_up', 'new', 'contacted']
  const leadLabel: Record<string, string> = {
    replied: 'Reply',
    followed_up: 'Follow up',
    new: 'Send',
    contacted: 'Waiting',
  }
  const orderedLeads = [...leads].sort((a, b) => leadOrder.indexOf(a.status) - leadOrder.indexOf(b.status))
  const profileUrl = normalizeExternalUrl(identity.profileUrl)

  return (
    <div className="space-y-6 pb-8">
      <div className="flex items-center gap-3">
        <Link
          href="/dashboard"
          className="rounded-md p-1.5 text-graphite transition-colors hover:bg-bone-raised hover:text-ink"
        >
          <ArrowLeft className="size-4" />
        </Link>
        <p className="text-mono-medium text-[10px] uppercase tracking-[0.14em] text-stone">
          Responsibility Workspace
        </p>
      </div>

      <header className="flex items-start gap-4">
        <div className="flex size-12 shrink-0 items-center justify-center">
          <ChannelLogo channel={identity.channel} className="size-10" />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="text-[24px] font-light tracking-[-0.02em] text-ink">
            {identity.identityName}
          </h1>
          <p className="flex flex-wrap items-center gap-1.5 text-[13px] text-graphite">
            <span>{identity.title || 'No title set'}</span>
            <span>·</span>
            <ChannelBadge channel={identity.channel} channelId={identity.channelId} />
          </p>
          <p className="mt-0.5 text-[11px] text-stone">Assigned to you</p>
          {profileUrl && (
            <a
              href={profileUrl}
              target="_blank"
              rel="noopener"
              className="mt-1 inline-flex items-center gap-1 text-[11px] text-graphite hover:text-ink"
            >
              View profile <ExternalLink className="size-3" />
            </a>
          )}
        </div>
      </header>

      <V4Panel>
        <V4PanelHeader
          eyebrow="Execute"
          title="Work this channel"
          hint={`${actions.length} action${actions.length === 1 ? '' : 's'} · each opens the surface that owns the work`}
        />
        <div className="grid gap-2.5 p-3 sm:grid-cols-2">
          {actions.map((action) => (
            <Link
              key={action.id}
              href={action.href}
              className={`group flex items-start gap-3 rounded-xl px-3.5 py-3 ring-1 transition-colors active:scale-[0.99] ${
                action.primary
                  ? 'bg-ink text-bone ring-ink hover:bg-ink/90'
                  : 'bg-bone-raised text-ink ring-line hover:bg-bone'
              }`}
            >
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-[13px] font-medium">
                  {action.label}
                  <ChevronRight
                    className="size-3.5 shrink-0 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-0.5"
                    aria-hidden
                  />
                </span>
                <span className={`mt-0.5 block text-[11px] ${action.primary ? 'text-bone/70' : 'text-stone'}`}>
                  {action.hint}
                </span>
              </span>
            </Link>
          ))}
        </div>
      </V4Panel>

      <DailyJobs jobs={jobsFromTargets([{ targets }])} workingDay={workingDay} policy={policy} />

      <div className="grid gap-4 lg:grid-cols-2">
        <V4Panel>
          <V4PanelHeader
            eyebrow="Pending"
            title="Your open tasks"
            hint={tasks.length > 0 ? `${tasks.length} open` : 'Nothing assigned'}
          />
          {tasks.length === 0 ? (
            <p className="px-4 py-4 text-[13px] text-graphite">
              No open tasks on this channel. Use Record work or the execution actions above.
            </p>
          ) : (
            <ul className="divide-y divide-line/70">
              {tasks.slice(0, 8).map((task) => (
                <li key={task.id}>
                  <Link href={task.href} className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-bone-raised">
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] text-ink">{task.title}</span>
                      <span className="block text-[11px] text-stone">
                        {task.kind}
                        {task.dueAt ? ` · due ${relativeTime(task.dueAt)}` : ''}
                      </span>
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ${
                        task.priority === 'CRITICAL' || task.priority === 'HIGH'
                          ? 'bg-orange-faint text-orange-ink ring-orange/20'
                          : 'bg-bone text-graphite ring-line'
                      }`}
                    >
                      {task.priority}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </V4Panel>

        <V4Panel>
          <V4PanelHeader
            eyebrow="History"
            title="Activity"
            hint={activity.length > 0 ? `Latest ${activity.length} events` : 'No recorded activity'}
          />
          {activity.length === 0 ? (
            <p className="px-4 py-4 text-[13px] text-graphite">
              No activity recorded on this channel yet. Sent messages, replies and outcomes appear here.
            </p>
          ) : (
            <ul className="divide-y divide-line/70">
              {activity.slice(0, 8).map((row) => {
                const body = (
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] text-ink">{row.event}</span>
                    <span className="block truncate text-[11px] text-stone">
                      {row.result ?? row.category} · {relativeTime(row.at)}
                    </span>
                  </span>
                )
                return (
                  <li key={row.id} className="px-4 py-2.5">
                    {row.href ? (
                      <Link href={row.href} className="block hover:bg-bone-raised">
                        {body}
                      </Link>
                    ) : (
                      body
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </V4Panel>
      </div>

      <section className="overflow-hidden rounded-lg border border-line bg-bone-raised">
        <div className="px-4 py-3">
          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-stone">People to work</p>
          <p className="mt-1 text-[13px] text-graphite">
            Reply first, then follow up, then send.
            {leads.length > 0 && (
              <span className="ml-1 text-stone">
                · {leadCounts.replied ?? 0} replied · {leadCounts.followed_up ?? 0} followed up · {leadCounts.new ?? 0} new
              </span>
            )}
          </p>
        </div>
        {orderedLeads.length === 0 ? (
          <p className="border-t border-line px-4 py-4 text-[13px] text-graphite">No open people on this profile. Pull more.</p>
        ) : (
          <ul className="divide-y divide-line/70 border-t border-line">
            {orderedLeads.slice(0, 12).map((lead) => (
              <li key={lead.id}>
                <Link href={`/leads/${lead.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-bone">
                  <span className="min-w-0 truncate text-[14px] text-ink">
                    {lead.company}
                    {lead.contactName ? <span className="text-graphite"> · {lead.contactName}</span> : null}
                  </span>
                  <span className="shrink-0 text-[12px] font-medium text-orange-ink">{leadLabel[lead.status] ?? lead.status}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

export function ResponsibilityWorkspaceSkeleton() {
  return (
    <div className="space-y-6 pb-8">
      <div className="flex items-center gap-3">
        <Skeleton className="size-8" />
        <Skeleton className="h-3 w-32" />
      </div>
      <div className="flex items-start gap-4">
        <Skeleton className="size-12 rounded-lg" />
        <div className="space-y-2">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-3 w-32" />
        </div>
      </div>
      <Skeleton className="h-32" />
      <div className="grid gap-3 sm:grid-cols-2">
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
      </div>
    </div>
  )
}
