'use client'

/**
 * Prominent sender-provenance strip on Lead Detail.
 *
 * Answers the four questions the owner actually asks about any outbound
 * message: which profile was used, who initiated it, through which platform,
 * and exactly when. An unverified or conflicting identity is stated as such —
 * it is never smoothed over to make the warning disappear.
 */
import { AlertTriangle, BadgeCheck, HelpCircle, ShieldAlert } from 'lucide-react'
import { cn } from 'cn'
import { resolveMessageProvenance, VERIFICATION_META } from '@/lib/sales/sender-provenance'
import { formatFullTimestamp } from '@/lib/ui/time'
import type { Profile } from '@/lib/domain/types'
import type { LeadDetail } from '@/lib/store/types'

const TONE_ICON = {
  success: BadgeCheck,
  warning: AlertTriangle,
  danger: ShieldAlert,
  neutral: HelpCircle,
} as const

const TONE_TEXT = {
  success: 'text-status-success',
  warning: 'text-status-warning',
  danger: 'text-status-danger',
  neutral: 'text-stone',
} as const

export function SenderIdentityStrip({
  lead,
  profiles = [],
  reps = [],
  timezone,
  assignments,
  coverage,
}: {
  lead: LeadDetail
  profiles?: readonly Profile[]
  reps?: ReadonlyArray<{ id: string; name: string }>
  timezone: string
  assignments?: ReadonlyArray<{ revenueIdentityId: string; repId: string }>
  coverage?: ReadonlyArray<{ profileId: string; repId: string; active?: boolean | null }>
}) {
  const lastOutbound = (lead.messages ?? [])
    .filter((m) => m.direction !== 'inbound' && m.sentAt)
    .sort((a, b) => (b.sentAt ?? '').localeCompare(a.sentAt ?? ''))[0] ?? null

  if (!lastOutbound) return null

  const p = resolveMessageProvenance(lastOutbound, { profiles, reps, assignments, coverage })
  const meta = VERIFICATION_META[p.verification]
  const Icon = TONE_ICON[meta.tone]
  const at = formatFullTimestamp(p.sentAt, timezone)

  return (
    <section
      className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-line bg-bone-raised/30 px-4 py-2.5"
      aria-label="Sender identity of the last outbound message"
    >
      <span className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Last send</span>
      <Field label="Sender profile">
        {p.profileName ?? <span className="text-stone">Not recorded</span>}
      </Field>
      <Field label="Sent by">
        {p.actorName ?? <span className="text-stone">Unknown operator</span>}
      </Field>
      <Field label="Platform">{p.platform ?? <span className="text-stone">Unknown</span>}</Field>
      <Field label="Verification">
        <span className={cn('inline-flex items-center gap-1 font-medium', TONE_TEXT[meta.tone])}>
          <Icon className="size-3.5" aria-hidden />
          {meta.label}
        </span>
      </Field>
      {at && <Field label="Sent">{at}</Field>}
      {(p.verification === 'UNVERIFIED' || p.verification === 'CONFLICTING') && p.explanation && (
        <p className={cn('w-full text-[11px]', TONE_TEXT[meta.tone])}>{p.explanation}</p>
      )}
    </section>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-1.5 text-[12px]">
      <span className="text-stone">{label}:</span>
      <span className="font-medium text-ink">{children}</span>
    </span>
  )
}
