import Link from 'next/link'
import { ArrowRight, Clock3, AlertTriangle, CheckCircle2, MinusCircle } from 'lucide-react'
import { cn } from 'cn'
import type { RepAction } from '@/lib/upwork-os/types'
import type { UpworkJob } from '@/lib/domain/types'

export function FreshnessBadge({ freshness }: { freshness: { state: string; reason: string; ageMinutes: number | null; minutesRemaining?: number | null } }) {
  const map: Record<string, { cls: string; icon: typeof CheckCircle2; label: string }> = {
    fresh: { cls: 'bg-ops-success/10 text-ops-success ring-ops-success/20', icon: CheckCircle2, label: 'Fresh' },
    priority: { cls: 'bg-ops-warning/10 text-ops-warning ring-ops-warning/20', icon: Clock3, label: 'Priority review' },
    stale: { cls: 'bg-ops-surface text-ops-stone ring-ops-line', icon: MinusCircle, label: 'Stale for rapid apply' },
    unverified: { cls: 'bg-ops-cobalt/10 text-ops-cobalt ring-ops-cobalt/20', icon: AlertTriangle, label: 'Freshness unverified' },
  }
  const item = map[freshness.state] ?? map.unverified
  const Icon = item.icon
  const remaining = freshness.minutesRemaining
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ring-1', item.cls)} title={freshness.reason}>
      <Icon className="size-3.5" aria-hidden />
      {item.label}
      {freshness.ageMinutes != null ? <span className="tabular-nums opacity-70">{freshness.ageMinutes}m</span> : null}
      {remaining != null && remaining > 0 ? (
        <span className="tabular-nums opacity-70">· closes in {remaining}m</span>
      ) : null}
    </span>
  )
}

export function ScoreBar({ label, value, hint, tone = 'neutral' }: { label: string; value: number; hint?: string; tone?: 'success' | 'warning' | 'neutral' | 'cobalt' }) {
  const pct = Math.max(0, Math.min(100, value))
  const fill = tone === 'success' ? 'bg-ops-success' : tone === 'warning' ? 'bg-ops-warning' : tone === 'cobalt' ? 'bg-ops-cobalt' : 'bg-ops-ink'
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-3 text-[12px]">
        <span className="text-ops-graphite">{label}</span>
        <span className="tabular-nums text-ops-ink">{Math.round(pct)}{hint ?? ''}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-ops-surface-2 ring-1 ring-ops-line">
        <div className={cn('h-full rounded-full transition-[width] duration-500', fill)} style={{ width: `${Math.max(pct, pct > 0 ? 6 : 0)}%` }} />
      </div>
    </div>
  )
}

/**
 * The three independent concepts. Attractiveness is the job's own score;
 * suitability is the profile; confidence is the evidence. They are shown side by
 * side precisely so a 100% keyword match cannot masquerade as a strong hire.
 */
export interface CandidateDisplay {
  profileId: string
  name: string
  attractiveness: number
  suitability: number
  confidence: number
  recommendation: string
  eligible: boolean
  keywordOnly: boolean
  reasons: string[]
  missing: string[]
}

export function ThreeConceptMatch({ candidate }: { candidate: Pick<CandidateDisplay, 'attractiveness' | 'suitability' | 'confidence'> }) {
  return (
    <div className="space-y-2">
      <ScoreBar label="Job attractiveness" value={candidate.attractiveness} tone="cobalt" hint="/100" />
      <ScoreBar
        label="Profile suitability"
        value={candidate.suitability}
        tone={candidate.suitability >= 70 ? 'success' : candidate.suitability >= 45 ? 'warning' : 'neutral'}
        hint="/100"
      />
      <ScoreBar label="Evidence confidence" value={Math.round(candidate.confidence * 100)} hint="%" />
    </div>
  )
}

export function CandidateRow({ candidate, rank }: { candidate: CandidateDisplay; rank: number }) {
  const map: Record<string, { label: string; cls: string }> = {
    apply: { label: 'Strong fit', cls: 'bg-ops-success/10 text-ops-success ring-ops-success/20' },
    consider: { label: 'Consider', cls: 'bg-ops-warning/10 text-ops-warning ring-ops-warning/20' },
    weak: { label: 'Weak fit', cls: 'bg-ops-surface text-ops-graphite ring-ops-line' },
    no_match: { label: 'No match', cls: 'bg-ops-surface text-ops-stone ring-ops-line' },
  }
  const recommendation = map[candidate.recommendation] ?? map.no_match
  return (
    <li className={cn('rounded-xl px-3.5 py-3 ring-1 transition-colors', candidate.eligible ? 'bg-ops-surface ring-ops-line' : 'bg-ops-surface/50 ring-ops-line/60 opacity-70')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-ops-surface-2 text-[11px] font-medium tabular-nums text-ops-graphite ring-1 ring-ops-line">{rank}</span>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-ops-ink">{candidate.name}</p>
            {candidate.keywordOnly ? (
              <p className="mt-0.5 text-[11px] text-ops-warning">Keyword overlap only — role evidence is missing.</p>
            ) : candidate.reasons[0] ? (
              <p className="mt-0.5 truncate text-[11px] text-ops-graphite">{candidate.reasons[0]}</p>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-medium ring-1', recommendation.cls)}>{recommendation.label}</span>
          <span className="font-mono text-[13px] tabular-nums text-ops-ink">{candidate.suitability}</span>
        </div>
      </div>
      {candidate.missing.length > 0 && (
        <ul className="mt-2 space-y-0.5 border-t border-ops-line/60 pt-2">
          {candidate.missing.slice(0, 3).map((item) => (
            <li key={item} className="text-[11px] text-ops-graphite">· {item}</li>
          ))}
        </ul>
      )}
    </li>
  )
}

export function ActionQueueList({ actions }: { actions: RepAction[] }) {
  if (actions.length === 0) {
    return (
      <div className="flex items-center gap-3 rounded-xl bg-ops-success/5 px-4 py-3 ring-1 ring-ops-success/15">
        <CheckCircle2 className="size-4 text-ops-success" aria-hidden />
        <p className="text-[13px] text-ops-success">You are caught up. New replies, interviews and fresh opportunities will appear here.</p>
      </div>
    )
  }
  return (
    <ul className="space-y-2">
      {actions.map((action) => (
        <li key={action.id}>
          <Link
            href={action.href}
            className="group flex items-start gap-3 rounded-xl bg-ops-surface px-4 py-3 ring-1 ring-ops-line transition-colors hover:bg-ops-surface-2"
          >
            <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-ops-surface-2 text-[11px] font-medium tabular-nums text-ops-graphite ring-1 ring-ops-line">
              {action.priority}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p className="text-[13px] font-medium text-ops-ink">{action.title}</p>
                {action.profileName ? <span className="text-[11px] text-ops-stone">· {action.profileName}</span> : null}
              </div>
              <p className="mt-0.5 text-[12px] text-ops-graphite">{action.why}</p>
              <p className="mt-1 text-[11px] text-ops-stone">{action.evidence}</p>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-ops-ink px-3 py-1.5 text-[12px] font-medium text-ops-surface transition-transform group-active:scale-[0.98]">
              {action.cta}
              <ArrowRight className="size-3.5" aria-hidden />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

export function OpportunityCard({ job, freshness, best }: { job: UpworkJob; freshness: { state: string; reason: string; ageMinutes: number | null; minutesRemaining?: number | null } | null; best: CandidateDisplay | null }) {
  const score = job.canonicalScore ?? (job.score != null ? Math.round(job.score * 10) : null)
  const preparation = preparationLabel(job.status)
  return (
    <Link
      href={`/upwork/${job.id}`}
      className="group flex flex-col gap-3 rounded-2xl bg-ops-surface p-4 ring-1 ring-ops-line transition-colors hover:bg-ops-surface-2"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-[13px] font-medium leading-snug text-ops-ink">{job.title}</p>
        {score != null && <span className="shrink-0 font-mono text-[15px] tabular-nums text-ops-ink">{score}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {freshness ? <FreshnessBadge freshness={freshness} /> : null}
        {preparation ? (
          <span className="rounded-full bg-ops-surface-2 px-2.5 py-1 text-[11px] font-medium text-ops-graphite ring-1 ring-ops-line">
            {preparation}
          </span>
        ) : null}
        {payLabel(job) ? <span className="text-[11px] text-ops-graphite">{payLabel(job)}</span> : null}
        {job.requiredSkills.slice(0, 3).map((skill) => (
          <span key={skill} className="rounded-full bg-ops-surface-2 px-2 py-0.5 text-[10px] text-ops-graphite ring-1 ring-ops-line">{skill}</span>
        ))}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-ops-line/60 pt-2.5">
        <div className="min-w-0">
          {best ? (
            <>
              <p className="truncate text-[12px] text-ops-ink">Best profile: {best.name}</p>
              <p className="text-[11px] text-ops-graphite">Suitability {best.suitability}/100 · confidence {Math.round(best.confidence * 100)}%</p>
            </>
          ) : (
            <p className="text-[12px] text-ops-graphite">No evidenced profile match yet</p>
          )}
        </div>
        <ArrowRight className="size-4 shrink-0 text-ops-stone transition-transform group-hover:translate-x-0.5" aria-hidden />
      </div>
    </Link>
  )
}

export function StatTile({ label, value, hint }: { label: string; value: number | string; hint?: string }) {
  return (
    <div className="rounded-xl bg-ops-surface px-4 py-3 ring-1 ring-ops-line">
      <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">{label}</p>
      <p className="mt-1 text-[22px] font-medium tabular-nums text-ops-ink">{value}</p>
      {hint ? <p className="mt-0.5 text-[11px] text-ops-graphite">{hint}</p> : null}
    </div>
  )
}

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-xl bg-ops-surface px-4 py-6 ring-1 ring-ops-line">
      <p className="text-[13px] font-medium text-ops-ink">{title}</p>
      {body ? <p className="text-[12px] text-ops-graphite">{body}</p> : null}
      {action}
    </div>
  )
}

/** The canonical lifecycle status as a human preparation state. */
export function preparationLabel(status: string | null | undefined): string | null {
  switch (status) {
    case 'DRAFT_READY':
      return 'Prepared'
    case 'APPLIED':
      return 'Applied'
    case 'CLIENT_REPLIED':
      return 'Client replied'
    case 'INTERVIEW':
      return 'Interview'
    case 'WON':
      return 'Won'
    case 'LOST':
      return 'Lost'
    case 'ARCHIVED':
      return 'Archived'
    case 'SAVED':
      return 'Saved'
    default:
      return null
  }
}

export function payLabel(job: { budgetMin: number | null; budgetMax: number | null; hourlyRateMin: number | null; hourlyRateMax: number | null }): string | null {  if (job.hourlyRateMin && job.hourlyRateMax) {
    return job.hourlyRateMin === job.hourlyRateMax ? `$${job.hourlyRateMin}/hr` : `$${job.hourlyRateMin}–$${job.hourlyRateMax}/hr`
  }
  if (job.budgetMin && job.budgetMax) {
    return job.budgetMin === job.budgetMax ? `$${job.budgetMin.toLocaleString()} fixed` : `$${job.budgetMin.toLocaleString()}–$${job.budgetMax.toLocaleString()} fixed`
  }
  if (job.budgetMin) return `$${job.budgetMin.toLocaleString()} fixed`
  return null
}
