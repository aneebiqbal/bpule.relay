'use client'

/**
 * Sticky right-context panel for Lead 360.
 *
 * Makes the record actionable: the canonical next action, who owns it, which
 * profile is sending, the relationship assessment when the client declined,
 * and open work. Unknown values are never zero and never fabricated — they
 * read "Not stated".
 */
import Link from 'next/link'
import { ArrowRight, ShieldCheck, ShieldOff, User } from 'lucide-react'
import { V4Avatar } from '@/components/v4/primitives'
import { formatFullTimestamp, formatRelativeTime } from '@/lib/ui/time'
import { deriveNextLeadAction } from '@/lib/relay/lead-state-machine'
import {
  COMMERCIAL_OBJECTIVE_LABEL,
  PERMISSION_LABEL,
  RESPONSE_INTENT_LABEL,
  reopenObjectiveFrom,
  type OpportunityAngle,
} from '@/lib/sales/relationship-intelligence'
import type { LeadDetail } from '@/lib/store/types'

const PERMISSION_TONE: Record<string, string> = {
  permitted: 'bg-status-success/10 text-status-success',
  requires_review: 'bg-status-warning/10 text-status-warning',
  opted_out: 'bg-status-danger/10 text-status-danger',
  blocked: 'bg-status-danger/10 text-status-danger',
  unknown: 'bg-bone text-stone',
}

export function LeadContextPanel({
  lead,
  senderProfileName,
  ownerName,
  now,
  timezone,
  hideNextAction = false,
}: {
  lead: LeadDetail
  senderProfileName: string | null
  ownerName: string | null
  now: number
  /** IANA zone used for every wall-clock value on this surface. */
  timezone: string
  /** The next action is rendered prominently in the main column when true. */
  hideNextAction?: boolean
}) {
  const nextAction = deriveNextLeadAction(lead)
  const relationship = nextAction.relationship ?? null
  const reopen = reopenObjectiveFrom(lead.commercialState)
  const lastActivity = lead.messages?.find((m) => m.sentAt)?.sentAt ?? null

  return (
    <aside className="space-y-4 lg:sticky lg:top-12">
      {hideNextAction ? null : (
      <section className="rounded-lg border border-line bg-bone-raised p-4">
        <h2 className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Next action</h2>
        <p className="mt-1.5 text-[13px] font-medium text-ink">{nextAction.primaryLabel}</p>
        <p className="mt-1 text-[12px] text-graphite">{nextAction.reason}</p>
        <Link
          href={`/leads/${lead.id}?tab=conversation`}
          className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid transition-transform active:scale-[0.98]"
        >
          Start
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </section>
      )}

      {reopen && (
        <section className="rounded-lg border border-cobalt/30 bg-bone-raised p-4" aria-label="Reopened objective">
          <h2 className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Reopened</h2>
          <p className="mt-1.5 text-[13px] font-medium text-ink">{COMMERCIAL_OBJECTIVE_LABEL[reopen.objective]}</p>
          {reopen.evidence.length > 0 && (
            <p className="mt-1 text-[12px] text-graphite">Evidence: {reopen.evidence.join(' ')}</p>
          )}
          {reopen.nextAction && (
            <p className="mt-1 text-[12px] text-ink"><span className="text-stone">Next action:</span> {reopen.nextAction}</p>
          )}
          <p className="mt-1 text-[10px] text-stone">The original decline and message history are preserved.</p>
        </section>
      )}

      {/* Relationship intelligence: only rendered when there is a decline to
          interpret. It separates intent, permission and relevance instead of
          collapsing them into "lost". */}
      {relationship && (
        <section className="rounded-lg border border-line bg-bone-raised p-4" aria-label="Relationship intelligence">
          <h2 className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Relationship</h2>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="rounded-full bg-bone px-2 py-0.5 text-[11px] font-medium text-graphite ring-1 ring-line">
              {RESPONSE_INTENT_LABEL[relationship.responseIntent]}
            </span>
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${PERMISSION_TONE[relationship.communicationPermission]}`}>
              {relationship.communicationPermission === 'opted_out' || relationship.communicationPermission === 'blocked'
                ? <ShieldOff className="size-3" aria-hidden />
                : <ShieldCheck className="size-3" aria-hidden />}
              {PERMISSION_LABEL[relationship.communicationPermission]}
            </span>
          </div>
          <p className="mt-2 text-[12px] leading-relaxed text-graphite">{relationship.summary}</p>

          <div className="mt-3 rounded-md border border-line/70 bg-bone-raised/60 px-2.5 py-2">
            <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Recommended next step</p>
            <p className="mt-0.5 text-[12px] font-medium text-ink">{relationship.recommendedNextAction}</p>
          </div>

          {relationship.angles.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {relationship.angles.map((angle, i) => (
                <li key={`${angle.objective}-${i}`} className="flex items-start gap-2 text-[12px]">
                  <BasisTag basis={angle.basis} />
                  <div className="min-w-0">
                    <p className="font-medium text-ink">
                      {COMMERCIAL_OBJECTIVE_LABEL[angle.objective]}
                      {angle.asset ? ` · ${angle.asset}` : ''}
                    </p>
                    <p className="text-[11px] text-stone">{angle.rationale}</p>
                    {angle.evidence.length > 0 && (
                      <p className="text-[11px] text-graphite">{angle.evidence.join(' ')}</p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {relationship.evidence.length > 0 && (
            <dl className="mt-3 space-y-1.5 text-[12px]">
              <div className="flex gap-2">
                <dt className="w-24 shrink-0 text-stone">Evidence</dt>
                <dd className="min-w-0 text-graphite">{relationship.evidence.join(' ')}</dd>
              </div>
              {relationship.assumptions.length > 0 && (
                <div className="flex gap-2">
                  <dt className="w-24 shrink-0 text-stone">Not established</dt>
                  <dd className="min-w-0 text-stone">{relationship.assumptions.join(' ')}</dd>
                </div>
              )}
            </dl>
          )}

          <ul className="mt-3 space-y-1.5 border-t border-line/60 pt-3">
            {relationship.actions.map((action) => (
              <li key={action.id} className="flex items-start gap-2 text-[12px]">
                <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${action.permitted ? 'bg-status-success' : 'bg-stone/50'}`} aria-hidden />
                <div className="min-w-0">
                  <p className={action.permitted ? 'font-medium text-ink' : 'text-stone'}>{action.label}</p>
                  <p className="text-[11px] text-stone">
                    {action.description}
                    {action.reason ? ` ${action.reason}` : ''}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[10px] text-stone">
            Relay recommends; you decide. No follow-up is scheduled automatically after a decline.
          </p>
        </section>
      )}

      <section className="rounded-lg border border-line bg-bone-raised p-4">
        <h2 className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Ownership</h2>
        <dl className="mt-2 space-y-2">
          <ContextRow label="Owner">
            {ownerName ? (
              <span className="inline-flex items-center gap-1.5">
                <V4Avatar name={ownerName} size="sm" />
                {ownerName}
              </span>
            ) : (
              <Unknown />
            )}
          </ContextRow>
          <ContextRow label="Sending profile">
            {senderProfileName ?? <Unknown />}
          </ContextRow>
          <ContextRow label="Open tasks">
            <Link href={`/leads/${lead.id}?tab=tasks`} className="text-[12px] text-orange-ink hover:underline">
              View tasks
            </Link>
          </ContextRow>
          <ContextRow label="Last activity">
            {lastActivity ? (
              <span suppressHydrationWarning>
                <span className="sr-only">at </span>
                {formatFullTimestamp(lastActivity, timezone)}
                <span className="text-stone"> · {formatRelativeTime(lastActivity, now)}</span>
              </span>
            ) : (
              <Unknown />
            )}
          </ContextRow>
        </dl>
      </section>

      <Link
        href={`/leads/${lead.id}?tab=conversation`}
        className="flex items-center gap-1.5 rounded-md border border-line px-3 py-2 text-[12px] font-medium text-ink transition-colors hover:bg-bone"
      >
        <User className="size-3.5" aria-hidden />
        Open in Inbox
      </Link>
    </aside>
  )
}

function ContextRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="shrink-0 text-[12px] text-stone">{label}</dt>
      <dd className="min-w-0 text-right text-[13px] text-ink">{children}</dd>
    </div>
  )
}

function Unknown() {
  return <span className="text-[12px] text-stone">Not stated</span>
}

function BasisTag({ basis }: { basis: OpportunityAngle['basis'] }) {
  const cls = basis === 'EVIDENCE'
    ? 'bg-status-success/10 text-status-success'
    : 'bg-bone text-stone ring-1 ring-line'
  return (
    <span className={`mt-0.5 inline-flex shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide ${cls}`}>
      {basis === 'EVIDENCE' ? 'Evidence' : 'Hypothesis'}
    </span>
  )
}
