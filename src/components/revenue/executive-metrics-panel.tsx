'use client'

/**
 * Executive unit-economics and attention panel.
 *
 * Extends the existing pipeline dashboard with the figures a manager cannot
 * get from the funnel alone: recorded AI spend per qualified opportunity,
 * draft approval / human edit rates, capability interest, and the open threads
 * that are waiting on a reply. Every figure is labelled Recorded, Estimate,
 * Partial estimate or Missing — no estimate is presented as an outcome.
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { CircleDollarSign, Inbox, MessageSquare, PencilLine } from 'lucide-react'
import { cn } from 'cn'
import { EmptyNote, Panel, Pill, StatTile, type Tone } from '@/components/dashboard/kit'
import { BASIS_LABEL, type MetricBasis } from '@/lib/revenue-intelligence/executive-metrics'

const RANGES = [
  { label: 'Today', value: 'today' },
  { label: '7d', value: '7d' },
  { label: '30d', value: '30d' },
  { label: '90d', value: '90d' },
]

const BASIS_TONE: Record<MetricBasis, Tone> = {
  ACTUAL: 'success',
  ESTIMATE: 'cobalt',
  PARTIAL_ESTIMATE: 'warning',
  MISSING: 'neutral',
}

interface DraftApproval {
  total: number
  generatedOnly: number
  reviewed: number
  approved: number
  edited: number
  approvalRate: number | null
  editRate: number | null
  basis: MetricBasis
}

interface CostPerQualified {
  costPerQualified: number | null
  totalCost: number
  qualified: number
  costCoverage: number
  totalAiCalls: number
  basis: MetricBasis
  reason: string | null
}

interface AttentionRow {
  leadId: string
  stage: string
  lastReplyAt: string | null
  lastSentAt: string | null
  followupCount: number
  company: string | null
  contactName: string | null
}

interface Attention {
  openConversations: number
  unassessable: number
  basis: MetricBasis
  replyAwaiting: AttentionRow[]
}

interface PendingDraft {
  id: string
  leadId: string | null
  type: string | null
  createdAt: string
  company: string | null
}

interface CapabilityInterest {
  totalLeads: number
  withData: number
  missing: number
  coverage: number
  basis: MetricBasis
  byCapability: Array<{ capability: string; count: number }>
}

interface ExecutiveData {
  draftApproval?: DraftApproval
  costPerQualified?: CostPerQualified
  attention?: Attention
  pendingDrafts?: PendingDraft[]
  capabilityInterest?: CapabilityInterest
}

const pct = (value: number | null): string => (value == null ? '—' : `${Math.round(value * 100)}%`)
const money = (value: number): string => `$${value.toFixed(2)}`

function relative(iso: string | null): string {
  if (!iso) return '—'
  const diff = Date.now() - Date.parse(iso)
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

function humanize(value: string): string {
  const text = value.replace(/[_-]+/g, ' ').trim().toLowerCase()
  return text ? text[0].toUpperCase() + text.slice(1) : 'Unknown'
}

export function ExecutiveMetricsPanel() {
  const [range, setRange] = useState('30d')
  const [data, setData] = useState<ExecutiveData | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch(`/api/admin/revenue-intelligence?range=${range}`, { credentials: 'include' })
      if (!res.ok) throw new Error(res.status === 403 ? 'You do not have access to revenue data.' : 'The metrics could not load.')
      setData(await res.json())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load')
    }
  }, [range])

  useEffect(() => { void load() }, [load])

  const draft = data?.draftApproval
  const cost = data?.costPerQualified
  const attention = data?.attention
  const drafts = data?.pendingDrafts ?? []
  const interest = data?.capabilityInterest

  return (
    <Panel
      title="Unit economics and attention"
      subtitle="Recorded outcomes, estimates and gaps — labelled, never merged."
      action={
        <div role="group" aria-label="Time range" className="inline-flex rounded-lg border border-line bg-bone p-0.5">
          {RANGES.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setRange(option.value)}
              aria-pressed={range === option.value}
              className={cn('rounded-md px-3 py-1 text-[12px] font-medium transition-colors', range === option.value ? 'bg-bone-raised text-ink shadow-sm' : 'text-stone hover:text-ink')}
            >
              {option.label}
            </button>
          ))}
        </div>
      }
    >
      {error ? <EmptyNote className="rounded-xl border border-dashed border-line">{error}</EmptyNote> : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label="AI cost / qualified"
          value={cost?.costPerQualified != null ? money(cost.costPerQualified) : '—'}
          icon={<CircleDollarSign className="size-3.5" />}
          tone={cost?.basis === 'PARTIAL_ESTIMATE' ? 'warning' : cost?.basis === 'MISSING' ? 'neutral' : 'cobalt'}
          sub={<BasisInline basis={cost?.basis} hint={`${cost?.qualified ?? 0} qualified`} />}
        />
        <StatTile
          label="Draft approval"
          value={pct(draft?.approvalRate ?? null)}
          icon={<MessageSquare className="size-3.5" />}
          tone={draft?.basis === 'MISSING' ? 'neutral' : 'cobalt'}
          sub={<BasisInline basis={draft?.basis} hint={`${draft?.reviewed ?? 0} reviewed`} />}
        />
        <StatTile
          label="Human edit rate"
          value={pct(draft?.editRate ?? null)}
          icon={<PencilLine className="size-3.5" />}
          tone={draft?.basis === 'MISSING' ? 'neutral' : 'orange'}
          sub={<BasisInline basis={draft?.basis} hint={`${draft?.edited ?? 0} of ${draft?.reviewed ?? 0} edited`} />}
        />
        <StatTile
          label="Replies awaiting"
          value={attention?.replyAwaiting.length ?? 0}
          icon={<Inbox className="size-3.5" />}
          tone={attention && attention.replyAwaiting.length > 0 ? 'warning' : 'success'}
          sub={`${attention?.openConversations ?? 0} open threads`}
        />
      </div>

      {cost?.reason ? <p className="mt-3 text-[11px] text-stone">{cost.reason}</p> : null}

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <AttentionList attention={attention} />
        <PendingDrafts drafts={drafts} />
      </div>

      <CapabilityRow interest={interest} />
    </Panel>
  )
}

function BasisInline({ basis, hint }: { basis?: MetricBasis; hint?: string }) {
  if (!basis) return <>{hint ?? '—'}</>
  return (
    <span className="inline-flex items-center gap-1.5">
      <Pill tone={BASIS_TONE[basis]}>{BASIS_LABEL[basis]}</Pill>
      {hint ? <span className="truncate">{hint}</span> : null}
    </span>
  )
}

function AttentionList({ attention }: { attention?: Attention }) {
  const rows = attention?.replyAwaiting ?? []
  return (
    <div className="rounded-xl border border-line bg-bone p-3">
      <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.16em] text-stone">Conversations needing attention</p>
      {rows.length === 0 ? (
        <EmptyNote>No open thread is waiting on a reply.</EmptyNote>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.leadId} className="rounded-lg border border-line/70 bg-bone-raised px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                {row.company || row.contactName ? (
                  <Link href={`/leads/${row.leadId}`} className="min-w-0 truncate text-[13px] font-medium text-ink hover:underline">
                    {row.company ?? row.contactName}
                  </Link>
                ) : (
                  <Link href={`/leads/${row.leadId}`} className="text-[13px] font-medium text-ink hover:underline">View lead</Link>
                )}
                <Pill tone="cobalt">{humanize(row.stage)}</Pill>
              </div>
              <p className="mt-1 text-[11px] text-stone">
                Client replied {relative(row.lastReplyAt)} · {row.followupCount} follow-up{row.followupCount === 1 ? '' : 's'} sent
              </p>
            </li>
          ))}
        </ul>
      )}
      {attention && attention.unassessable > 0 ? (
        <p className="mt-2 text-[11px] text-stone">{attention.unassessable} open thread{attention.unassessable === 1 ? '' : 's'} lack timestamps and could not be assessed.</p>
      ) : null}
    </div>
  )
}

function PendingDrafts({ drafts }: { drafts: PendingDraft[] }) {
  return (
    <div className="rounded-xl border border-line bg-bone p-3">
      <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.16em] text-stone">Drafts never reviewed</p>
      {drafts.length === 0 ? (
        <EmptyNote>No generated draft is waiting on a decision.</EmptyNote>
      ) : (
        <ul className="space-y-2">
          {drafts.map((draft) => (
            <li key={draft.id} className="flex items-center justify-between gap-2 rounded-lg border border-line/70 bg-bone-raised px-3 py-2">
              {draft.leadId ? (
                <Link href={`/leads/${draft.leadId}`} className="min-w-0 truncate text-[13px] font-medium text-ink hover:underline">
                  {draft.company ?? 'View lead'}
                </Link>
              ) : (
                <span className="text-[13px] text-ink">Orphaned draft</span>
              )}
              <span className="shrink-0 text-[11px] text-stone">{humanize(draft.type ?? 'message')} · {relative(draft.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function CapabilityRow({ interest }: { interest?: CapabilityInterest }) {
  if (!interest || interest.withData === 0) {
    return (
      <p className="mt-4 text-[11px] text-stone">
        Product / capability interest: no lead in this window has recorded requested capabilities.
      </p>
    )
  }
  const top = interest.byCapability.slice(0, 8)
  return (
    <div className="mt-4 rounded-xl border border-line bg-bone p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-stone">Requested capabilities</p>
        <span className="text-[11px] text-stone">
          <BasisInline basis={interest.basis} /> · {interest.withData} of {interest.totalLeads} leads ({pct(interest.coverage)})
        </span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {top.map((row) => (
          <span key={row.capability} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-bone-raised px-2.5 py-1 text-[11px] text-graphite">
            {row.capability}
            <span className="font-medium tabular-nums text-ink">{row.count}</span>
          </span>
        ))}
      </div>
      {interest.missing > 0 ? (
        <p className="mt-2 text-[11px] text-stone">{interest.missing} lead{interest.missing === 1 ? '' : 's'} without capability data — a low count is not proof of no demand.</p>
      ) : null}
    </div>
  )
}
