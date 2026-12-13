'use client'

/**
 * Employee 360 — Messages.
 *
 * The actual outbound drafts and logged sent messages attributable to this
 * employee, from the canonical `messages` table. No generated or invented
 * content; an empty list says so honestly.
 */
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { cn } from 'cn'
import { V4Chip, V4Empty, V4Panel } from '@/components/v4/primitives'

export interface RepMessageRow {
  id: string
  leadId: string
  leadCompany: string
  type: string
  channel: string | null
  state: 'draft' | 'sent'
  body: string
  sentAt: string | null
  createdAt: string
  sendDisposition: string | null
}

const CHANNEL_LABEL: Record<string, string> = {
  linkedin: 'LinkedIn',
  upwork: 'Upwork',
  email: 'Email',
  direct_apply: 'Direct apply',
  easy_apply: 'Easy Apply',
  other: 'Other',
}

function channelLabel(channel: string | null): string {
  if (!channel) return 'Channel unknown'
  return CHANNEL_LABEL[channel] ?? channel
}

function typeLabel(type: string): string {
  return type.replace(/_/g, ' ').toLowerCase()
}

export function RepMessages({ rows, repName }: { rows: RepMessageRow[]; repName: string }) {
  const [state, setState] = useState<'all' | 'draft' | 'sent'>('all')
  const visible = useMemo(() => (state === 'all' ? rows : rows.filter((row) => row.state === state)), [rows, state])
  const drafts = rows.filter((row) => row.state === 'draft').length

  return (
    <V4Panel>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Messages</p>
          <h2 className="mt-1 text-[16px] font-medium tracking-[-0.01em] text-ink">
            Drafts &amp; sent messages
          </h2>
          <p className="mt-0.5 text-[12px] text-stone">
            Actual outbound records for {repName}. Drafts are not sent work.
          </p>
        </div>
        <div className="flex rounded-lg border border-line bg-bone p-0.5" role="group" aria-label="Message state">
          {(
            [
              { value: 'all', label: `All ${rows.length}` },
              { value: 'draft', label: `Drafts ${drafts}` },
              { value: 'sent', label: `Sent ${rows.length - drafts}` },
            ] as const
          ).map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={state === option.value}
              onClick={() => setState(option.value)}
              className={cn(
                'rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors',
                state === option.value ? 'bg-bone text-ink shadow-sm' : 'text-graphite hover:text-ink',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="mt-3">
          <V4Empty
            title={rows.length === 0 ? 'No messages recorded' : 'Nothing in this view'}
            body={
              rows.length === 0
                ? 'When this person generates or sends an outbound message it appears here.'
                : 'Switch the state filter to see the rest.'
            }
          />
        </div>
      ) : (
        <ul className="mt-3 space-y-2">
          {visible.map((row) => (
            <li key={row.id} className="rounded-xl border border-line/70 bg-bone p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <V4Chip tone={row.state === 'sent' ? 'success' : 'neutral'}>
                    {row.state === 'sent' ? 'Sent' : 'Draft'}
                  </V4Chip>
                  <span className="truncate text-[13px] font-medium text-ink">{row.leadCompany}</span>
                  <span className="text-[11px] text-stone">
                    {channelLabel(row.channel)} · {typeLabel(row.type)}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2 text-[11px] text-stone">
                  {row.sendDisposition ? <span>{row.sendDisposition}</span> : null}
                  <span suppressHydrationWarning>{row.sentAt?.slice(0, 10) ?? row.createdAt.slice(0, 10)}</span>
                  <Link href={`/leads/${row.leadId}`} className="font-medium text-graphite hover:text-ink">
                    Open lead
                  </Link>
                </div>
              </div>
              <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-[12px] text-graphite">{row.body || '—'}</p>
            </li>
          ))}
        </ul>
      )}
    </V4Panel>
  )
}
