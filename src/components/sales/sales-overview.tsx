'use client'

import Link from 'next/link'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import { cn } from 'cn'
import { PageHeader } from '@/components/ui/page-header'
import type { SalesOverview, SalesQueueItem, SalesSignal } from '@/lib/sales/overview'
import { ChannelLogo } from '@/components/ui/channel-logo'

interface SalesOverviewViewProps {
  overview: SalesOverview
  channels: Array<{ key: string; label: string }>
  organizationName: string
  scopeNote: string
}

/**
 * Sales overview — a command center, not a card grid.
 *
 * The one decision is the focal point; the seven signals are the health strip;
 * the queue is the bounded work list. Every row links to the canonical record
 * it came from, so the overview never becomes a second CRM.
 */
export function SalesOverviewView({ overview, channels, organizationName, scopeNote }: SalesOverviewViewProps) {
  const { next, signals, queue } = overview
  const totalSignals = signals.reduce((sum, signal) => sum + signal.count, 0)

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Sales"
        title="What should happen next"
        description={`${organizationName} · ${scopeNote} · ${totalSignals} item${totalSignals === 1 ? '' : 's'} across ${signals.length} acquisition signals`}
      />

      {next ? (
        <section
          aria-label="Next action"
          className="rounded-xl border border-line bg-bone-raised p-4 sm:p-5"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-1.5">
              <p className="text-mono-medium text-[10px] uppercase tracking-[0.14em] text-orange">
                Next action
              </p>
              <h2 className="text-[17px] font-medium leading-snug text-ink">{next.title}</h2>
              <p className="text-[13px] leading-relaxed text-graphite">{next.subtitle}</p>
              {next.meta ? (
                <p className="text-[11px] uppercase tracking-[0.14em] text-stone">{next.meta}</p>
              ) : null}
            </div>
            <Link
              href={next.href}
              className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg bg-ink px-3.5 py-2 text-[13px] font-medium text-bone transition-transform active:scale-[0.98]"
            >
              {next.actionLabel}
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </div>
        </section>
      ) : (
        <section className="rounded-xl border border-line bg-bone-raised px-4 py-8 text-center">
          <p className="text-[14px] font-medium text-ink">Nothing needs you right now</p>
          <p className="mt-1 text-[12px] text-graphite">
            New replies, opportunities and assigned work will appear here the moment they need action.
          </p>
        </section>
      )}

      <section aria-label="Acquisition signals" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {signals.map((signal) => (
          <SignalCard key={signal.key} signal={signal} />
        ))}
      </section>

      <section aria-label="Priority queue">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-[13px] font-medium text-ink">Priority queue</h2>
          <span className="text-[11px] tabular-nums text-stone">{queue.length} open</span>
        </div>
        {queue.length === 0 ? (
          <div className="rounded-xl border border-line bg-bone-raised px-4 py-6 text-center text-[12px] text-graphite">
            No prepared work is waiting. Continue the profile work from a channel below.
          </div>
        ) : (
          <ul className="overflow-hidden rounded-xl border border-line bg-bone-raised">
            {queue.map((item, index) => (
              <QueueRow key={`${item.signal}:${item.id}`} item={item} bordered={index > 0} />
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Channels">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-[13px] font-medium text-ink">Channels</h2>
          <span className="text-[11px] text-stone">{channels.length} enabled</span>
        </div>
        {channels.length === 0 ? (
          <div className="rounded-xl border border-line bg-bone-raised px-4 py-6 text-center text-[12px] text-graphite">
            No channels are assigned to you yet.
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {channels.map((channel) => (
              <Link
                key={channel.key}
                href={`/sales?channel=${encodeURIComponent(channel.key)}`}
                className="inline-flex items-center gap-2 rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[12px] font-medium text-graphite transition-colors hover:border-line-organic hover:text-ink"
              >
                <ChannelLogo channel={channel.key} className="size-3.5" />
                {channel.label}
                <ArrowUpRight className="size-3 text-stone" aria-hidden />
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

function SignalCard({ signal }: { signal: SalesSignal }) {
  const hasWork = signal.count > 0
  return (
    <Link
      href={signal.href}
      className={cn(
        'group rounded-xl border border-line bg-bone-raised px-3 py-3 transition-colors hover:border-line-organic',
        !hasWork && 'opacity-70',
      )}
    >
      <p className="text-[11px] leading-tight text-graphite">{signal.label}</p>
      <p className="mt-1.5 text-[22px] font-medium leading-none tabular-nums text-ink">
        {signal.count}
      </p>
      <p className="mt-1 text-[10px] uppercase tracking-[0.14em] text-stone">
        {hasWork ? 'Open' : 'Clear'}
      </p>
    </Link>
  )
}

function QueueRow({ item, bordered }: { item: SalesQueueItem; bordered: boolean }) {
  return (
    <li className={cn('flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-bone', bordered && 'border-t border-line/70')}>
      <span
        aria-hidden
        className={cn(
          'size-1.5 shrink-0 rounded-full',
          item.priority === 'urgent' && 'bg-orange',
          item.priority === 'high' && 'bg-orange-light',
          item.priority === 'medium' && 'bg-stone-light',
          item.priority === 'low' && 'bg-line-organic',
        )}
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-ink">{item.title}</p>
        <p className="truncate text-[11px] text-stone">{item.subtitle}</p>
      </div>
      <span className="hidden shrink-0 text-[10px] uppercase tracking-[0.14em] text-stone sm:inline">
        {item.signal.replace('_', ' ')}
      </span>
      <Link
        href={item.href}
        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line bg-bone-raised px-2.5 py-1.5 text-[12px] font-medium text-graphite transition-colors hover:border-line-organic hover:text-ink"
      >
        {item.actionLabel}
        <ArrowRight className="size-3" aria-hidden />
      </Link>
    </li>
  )
}
