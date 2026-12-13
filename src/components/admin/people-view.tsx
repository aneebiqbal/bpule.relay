'use client'

import { use, useState } from 'react'
import Link from 'next/link'
import { ChevronDown, ChevronRight, Users, Settings, CheckCircle2 } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { StatusBadge } from '@/components/ui/status-badge'
import { InvitePersonDialog } from './invite-person-dialog'

interface PeopleData {
  orgName: string
  teams: Array<{ id: string; name: string; description: string | null }>
  people: Array<{
    id: string
    name: string
    role: string
    managedTeams: Array<{ id: string; name: string }>
    memberTeams: Array<{ id: string; name: string }>
  }>
  owners: Array<{ id: string; name: string; role: string; managedTeams: any[]; memberTeams: any[] }>
  admins: Array<{ id: string; name: string; role: string; managedTeams: any[]; memberTeams: any[] }>
  managers: Array<{ id: string; name: string; role: string; managedTeams: any[]; memberTeams: any[] }>
  members: Array<{ id: string; name: string; role: string; managedTeams: any[]; memberTeams: any[] }>
  isOwner: boolean
}

export function PeopleView({ dataPromise }: { dataPromise: Promise<PeopleData> }) {
  const data = use(dataPromise)
  const [expandedTeams, setExpandedTeams] = useState<Set<string>>(new Set())

  const toggleTeam = (teamId: string) => {
    setExpandedTeams((prev) => {
      const next = new Set(prev)
      if (next.has(teamId)) next.delete(teamId)
      else next.add(teamId)
      return next
    })
  }

  const totalPeople = data.people.length
  const totalTeams = data.teams.length

  const roleDescription = (role: string) => ROLE_DESCRIPTIONS[role] ?? 'Executes their own work.'

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-5 py-6 sm:px-6">
      {/* Header */}
      <div className="flex items-end justify-between">
        <div>
          <p className="text-mono-medium text-[10px] uppercase tracking-[0.14em] text-orange-ink">Organization</p>
          <h1 className="mt-1 text-[26px] font-medium tracking-[-0.02em] text-ink">{data.orgName}</h1>
          <p className="mt-1 text-[13px] text-graphite">{totalPeople} people · {totalTeams} teams</p>
        </div>
        <div className="flex gap-2">
          <BypassAllButton />
          <InvitePersonDialog isOwner={data.isOwner} />
        </div>
      </div>

      {/* Summary */}
      <div className="grid gap-3 sm:grid-cols-4">
        <div className="rounded border border-line px-4 py-3">
          <p className="text-mono-medium text-[9px] uppercase tracking-[0.14em] text-stone">Total people</p>
          <p className="mt-1 text-[22px] font-medium text-ink">{totalPeople}</p>
        </div>
        <div className="rounded border border-orange/20 bg-orange/5 px-4 py-3">
          <p className="text-mono-medium text-[9px] uppercase tracking-[0.14em] text-orange-ink">Owners</p>
          <p className="mt-1 text-[22px] font-medium text-ink">{data.owners.length}</p>
        </div>
        <div className="rounded border border-cobalt/20 bg-cobalt/5 px-4 py-3">
          <p className="text-mono-medium text-[9px] uppercase tracking-[0.14em] text-cobalt-ink">Admins</p>
          <p className="mt-1 text-[22px] font-medium text-ink">{data.admins.length}</p>
        </div>
        <div className="rounded border border-line px-4 py-3">
          <p className="text-mono-medium text-[9px] uppercase tracking-[0.14em] text-ststone">Managers</p>
          <p className="mt-1 text-[22px] font-medium text-ink">{data.managers.length}</p>
        </div>
      </div>

      {/* What a role can do — plain language, from the canonical capability set. */}
      <section className="rounded-lg border border-line bg-bone-raised px-4 py-3">
        <p className="text-mono-medium text-[10px] uppercase tracking-[0.14em] text-stone">What each role can do</p>
        <dl className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
          {Object.entries(ROLE_DESCRIPTIONS).map(([role, description]) => (
            <div key={role} className="flex gap-2 text-[12px]">
              <dt className="shrink-0 font-medium text-ink">{role}</dt>
              <dd className="text-graphite">{description}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Directory: every person, one row each. Nothing hides behind a team
          accordion, so a role can never disappear from the page. */}
      <section className="space-y-2">
        <p className="text-mono-medium text-[10px] uppercase tracking-[0.14em] text-stone">People</p>
        <div className="overflow-x-auto rounded-lg border border-line" tabIndex={0} role="region" aria-label="People directory, horizontally scrollable">
          <table className="w-full min-w-[760px] border-collapse text-left">
            <thead>
              <tr className="border-b border-line text-[10px] uppercase tracking-[0.14em] text-stone">
                <th scope="col" className="px-3 py-2 font-medium">Person</th>
                <th scope="col" className="px-3 py-2 font-medium">Role</th>
                <th scope="col" className="px-3 py-2 font-medium">Teams</th>
                <th scope="col" className="px-3 py-2 font-medium">Manages</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Manage</th>
              </tr>
            </thead>
            <tbody>
              {data.people.map((person) => (
                <tr key={person.id} className="border-b border-line/60 last:border-0 hover:bg-bone-raised/60">
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-solid text-[10px] font-medium text-on-solid">
                        {person.name.charAt(0)}
                      </div>
                      <span className="text-[13px] font-medium text-ink">{person.name}</span>
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <StatusBadge status={person.role} variant={person.role === 'OWNER' ? 'orange' : person.role === 'ADMIN' ? 'cobalt' : person.role === 'MANAGER' ? 'success' : 'neutral'} />
                    <span className="mt-0.5 block text-[10px] text-stone">{roleDescription(person.role)}</span>
                  </td>
                  <td className="max-w-[220px] px-3 py-2.5 text-[12px] text-graphite">
                    {person.memberTeams.length > 0 ? person.memberTeams.map((t) => t.name).join(', ') : '—'}
                  </td>
                  <td className="max-w-[220px] px-3 py-2.5 text-[12px] text-graphite">
                    {person.managedTeams.length > 0 ? person.managedTeams.map((t) => t.name).join(', ') : '—'}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <Link
                      href={`/team/${person.id}`}
                      className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[11px] font-medium text-graphite transition-colors hover:bg-bone-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
                    >
                      Open <ChevronRight className="size-3" aria-hidden />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-stone">
          Routine operations — assignments, schedules, leave, targets, tasks and feedback — live in Team → People and each person&apos;s workspace. This page is the organization view.
        </p>
      </section>

      {/* Teams */}
      {data.teams.map((team) => {
        const teamManagers = data.managers.filter((m) => m.managedTeams.some((t) => t.id === team.id))
        const teamMembers = data.members.filter((m) => m.memberTeams.some((t) => t.id === team.id))
        const isExpanded = expandedTeams.has(team.id)
        const totalInTeam = teamManagers.length + teamMembers.length

        return (
          <section key={team.id} className="rounded-lg border border-line bg-bone-raised overflow-hidden">
            <button
              onClick={() => toggleTeam(team.id)}
              className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-bone"
            >
              {isExpanded ? <ChevronDown className="size-4 text-stone" /> : <ChevronRight className="size-4 text-stone" />}
              <Users className="size-4 text-cobalt-ink" />
              <div className="flex-1">
                <p className="text-[14px] font-medium text-ink">{team.name}</p>
                {team.description && <p className="text-[12px] text-graphite">{team.description}</p>}
              </div>
              <span className="text-[12px] text-graphite">{totalInTeam} members</span>
            </button>

            {isExpanded && (
              <div className="border-t border-line px-4 py-3 text-[12px] text-graphite">
                {totalInTeam === 0
                  ? 'No members yet.'
                  : [...teamManagers, ...teamMembers].map((person) => person.name).join(', ')}
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}

const ROLE_DESCRIPTIONS: Record<string, string> = {
  OWNER: 'Full access, including roles, billing and organization settings.',
  ADMIN: 'Manages people, work setup, targets, channels and system settings.',
  MANAGER: 'Manages their team’s assignments, schedules, performance and feedback.',
  MEMBER: 'Executes their own work on assigned profiles.',
}

function BypassAllButton() {
  const [status, setStatus] = useState<'idle' | 'running' | 'done' | 'error'>('idle')
  const [result, setResult] = useState<{ created: number; skipped: number } | null>(null)

  async function handleBypass() {
    if (!confirm('Skip voice-calibration onboarding for every rep without a voice profile?')) return
    setStatus('running'); setResult(null)
    try {
      const res = await fetch('/api/admin/people/bypass-onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ all: true }) })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Failed')
      setResult({ created: json.created, skipped: json.skipped })
      setStatus('done')
    } catch { setStatus('error') }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" onClick={handleBypass} disabled={status === 'running'} className="flex items-center gap-1.5 rounded border border-line px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-bone disabled:opacity-50">
        <Settings className="size-3.5" />
        {status === 'running' ? 'Running…' : 'Bypass Onboarding'}
      </button>
      {status === 'done' && result && (
        <p className="text-[10px] text-status-success flex items-center gap-1"><CheckCircle2 className="size-3" />{result.created} created · {result.skipped} skipped</p>
      )}
    </div>
  )
}

export function PeopleViewSkeleton() {
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-5 py-6 sm:px-6">
      <div className="space-y-2">
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-3.5 w-48" />
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        {[0,1,2,3].map(i => (<Skeleton key={i} className="h-20" />))}
      </div>
      <div className="space-y-2">
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
      </div>
    </div>
  )
}
