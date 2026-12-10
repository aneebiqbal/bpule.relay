'use client'

/**
 * Rep daily surface — the eight things a rep must see on login, each with one
 * obvious next action.
 *
 * Pure presentation over `deriveRepDailySurface`. No fetching, no new numbers,
 * no second scoring. The cells deep-link to the canonical surface; the three
 * compact lists cover the work that has no other home on this page.
 */
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { cn } from 'cn'
import { V4Chip, V4Panel, V4PanelHeader } from '@/components/v4/primitives'
import {
  RELATIONSHIP_LABELS,
  type RepDailySurface,
  type RepRelationship,
} from '@/lib/rep-day/surface'

const RELATIONSHIP_TONE: Record<RepRelationship, 'neutral' | 'warning' | 'info'> = {
  opportunity: 'info',
  talent: 'warning',
  partnership: 'warning',
  channel: 'warning',
  unknown: 'neutral',
}

function Cell({
  label,
  value,
  hint,
  href,
  tone,
}: {
  label: string
  value: string | number
  hint?: string
  href?: string
  tone?: string
}) {
  const body = (
    <>
      <p className="truncate text-[11px] text-graphite">{label}</p>
      <p className={cn('mt-1 text-[22px] font-medium leading-none tracking-tight tabular-nums', tone ?? 'text-ink')}>
        {value}
      </p>
      {hint ? <p className="mt-1 truncate text-[11px] text-stone">{hint}</p> : null}
    </>
  )
  const shell =
    'min-w-0 rounded-xl bg-bone-raised px-3.5 py-3 ring-1 ring-line transition-colors'
  if (!href) return <div className={shell}>{body}</div>
  return (
    <Link href={href} className={cn(shell, 'hover:bg-bone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40')}>
      {body}
    </Link>
  )
}

function RowAction({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-colors hover:bg-cobalt-ink active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
    >
      {label}
      <ChevronRight className="size-3.5" aria-hidden />
    </Link>
  )
}

export function RepTodaySurface({
  surface,
  isWorkingDay,
}: {
  surface: RepDailySurface
  isWorkingDay: boolean
}) {
  const { counts } = surface
  const targetPct = counts.targetTotal > 0 ? Math.min(100, Math.round((counts.targetDone / counts.targetTotal) * 100)) : null

  return (
    <section aria-label="Today's surface">
      <V4Panel>
        <V4PanelHeader
          eyebrow="Today's surface"
          title="Eight things that matter"
          hint={isWorkingDay ? 'Assigned, due and waiting — in one place' : 'Day off — numbers are not due'}
        />

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Cell label="Assigned profiles" value={counts.profiles} hint="today" href="/team/profiles" />
          <Cell label="Assigned channels" value={counts.channels} hint="you can work" href="/team/profiles" />
          <Cell
            label="Today's targets"
            value={counts.targetTotal > 0 ? `${counts.targetDone}/${counts.targetTotal}` : '—'}
            hint={targetPct != null ? `${targetPct}% complete` : 'no daily plan'}
            href="/dashboard#targets"
          />
          <Cell
            label="Completed activities"
            value={counts.completed}
            hint={`${surface.completed.filter((row) => row.origin === 'manual').length} manual · ${surface.completed.filter((row) => row.origin === 'system').length} system`}
            href="/reports/activity"
          />
          <Cell
            label="Remaining work"
            value={counts.remaining}
            hint="replies · follow-ups · tasks · targets"
            href="/tasks?view=today"
          />
          <Cell
            label="Client replies"
            value={counts.replies}
            hint="waiting on you"
            tone={counts.replies > 0 ? 'text-status-warning' : undefined}
            href="/chats?view=waiting_me"
          />
          <Cell
            label="Overdue tasks"
            value={counts.overdue}
            hint="past due"
            tone={counts.overdue > 0 ? 'text-status-danger' : undefined}
            href="/tasks?view=overdue"
          />
          <Cell
            label="Opportunities"
            value={counts.opportunities}
            hint="need action"
            tone={counts.opportunities > 0 ? 'text-cobalt-ink' : undefined}
            href="/opportunities"
          />
        </div>

        {surface.replies.length > 0 && (
          <div className="mt-5">
            <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Important client replies</p>
            <ul className="mt-2 divide-y divide-line/70 overflow-hidden rounded-xl ring-1 ring-line">
              {surface.replies.map((reply) => (
                <li key={reply.id} className="flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-bone">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-ink">{reply.company}</p>
                    <p className="truncate text-[12px] text-graphite">{reply.preview}</p>
                    <p className="mt-0.5 text-[11px] text-stone">waiting {reply.waited}</p>
                  </div>
                  <RowAction href={reply.href} label="Reply" />
                </li>
              ))}
            </ul>
          </div>
        )}

        {surface.overdue.length > 0 && (
          <div className="mt-5">
            <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Overdue work</p>
            <ul className="mt-2 divide-y divide-line/70 overflow-hidden rounded-xl ring-1 ring-line">
              {surface.overdue.map((row) => (
                <li key={row.id} className="flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-bone">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-ink">{row.title}</p>
                    <p className="mt-0.5 text-[11px] text-stone">
                      {row.source === 'ASSIGNED' ? 'Assigned task' : 'Client work'} · {row.waited} overdue
                    </p>
                  </div>
                  <RowAction href={row.href} label="Open" />
                </li>
              ))}
            </ul>
          </div>
        )}

        {surface.opportunities.length > 0 && (
          <div className="mt-5">
            <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Commercial opportunities</p>
            <ul className="mt-2 divide-y divide-line/70 overflow-hidden rounded-xl ring-1 ring-line">
              {surface.opportunities.map((row) => (
                <li key={row.id} className="flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-bone">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-ink">{row.company}</p>
                    <p className="truncate text-[12px] text-graphite">{row.action}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <V4Chip tone={RELATIONSHIP_TONE[row.relationship]}>
                        {RELATIONSHIP_LABELS[row.relationship]}
                      </V4Chip>
                    </div>
                  </div>
                  <RowAction href={row.href} label={row.prepare ? 'Prepare' : 'Open'} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </V4Panel>
    </section>
  )
}
