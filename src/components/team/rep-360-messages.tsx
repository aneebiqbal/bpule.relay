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
import { OpsChip, OpsEmpty, OpsPanel, OpsPanelHeader, OpsSegmented } from '@/components/ops/kit'
import { channelLabel } from '@/lib/profiles/channel'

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

function typeLabel(type: string): string {
  return type.replace(/_/g, ' ').toLowerCase()
}

export function RepMessages({ rows, repName }: { rows: RepMessageRow[]; repName: string }) {
  const [state, setState] = useState<'all' | 'draft' | 'sent'>('all')
  const visible = useMemo(() => (state === 'all' ? rows : rows.filter((row) => row.state === state)), [rows, state])
  const drafts = rows.filter((row) => row.state === 'draft').length

  return (
    <OpsPanel>
      <OpsPanelHeader
        eyebrow="Messages"
        title="Drafts & sent messages"
        hint={`Actual outbound records for ${repName}. Drafts are not sent work.`}
        action={
          <OpsSegmented
            size="sm"
            label="Message state"
            value={state}
            onChange={setState}
            options={[
              { value: 'all', label: `All ${rows.length}` },
              { value: 'draft', label: `Drafts ${drafts}` },
              { value: 'sent', label: `Sent ${rows.length - drafts}` },
            ]}
          />
        }
      />
      {visible.length === 0 ? (
        <div className="mt-4">
          <OpsEmpty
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
            <li key={row.id} className="rounded-xl bg-ops-surface p-3 ring-1 ring-ops-line">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <OpsChip tone={row.state === 'sent' ? 'success' : 'neutral'}>{row.state === 'sent' ? 'Sent' : 'Draft'}</OpsChip>
                  <span className="truncate text-[13px] font-medium text-ops-ink">{row.leadCompany}</span>
                  <span className="text-[11px] text-ops-stone">
                    {channelLabel(row.channel)} · {typeLabel(row.type)}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2 text-[11px] text-ops-stone">
                  {row.sendDisposition ? <span>{row.sendDisposition}</span> : null}
                  <span suppressHydrationWarning>{row.sentAt?.slice(0, 10) ?? row.createdAt.slice(0, 10)}</span>
                  <Link href={`/leads/${row.leadId}`} className="font-medium text-ops-graphite transition-colors hover:text-ops-ink">
                    Open lead
                  </Link>
                </div>
              </div>
              <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-[12px] text-ops-graphite">{row.body || '—'}</p>
            </li>
          ))}
        </ul>
      )}
    </OpsPanel>
  )
}