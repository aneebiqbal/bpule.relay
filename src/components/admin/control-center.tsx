'use client'

/**
 * Admin Control Center — assignment issues and data management.
 *
 * Routine people, profile, channel, target and task management lives in the
 * unified Team workspace (`/team`); this surface keeps only the admin-only
 * reconciliation queue and data tools, so there is one place to do routine work.
 */
import { useState } from 'react'
import Link from 'next/link'
import { cn } from 'cn'
import { IssuesData } from './issues-data'
import { DataManagement } from './data-management'
import type { ReconcileReport } from '@/lib/profiles/reconcile'
import type { TeamProfileDirectoryRow } from '@/lib/team/profiles'

type Tab = 'issues' | 'data'

export function ControlCenter({
  profiles,
  report,
  isAdmin,
}: {
  profiles: TeamProfileDirectoryRow[]
  report: ReconcileReport
  isAdmin: boolean
}) {
  const [tab, setTab] = useState<Tab>('issues')
  const openIssues = report.findings.length

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-mono-medium text-[10px] uppercase tracking-[0.18em] text-stone">Admin / Control Center</p>
          <h1 className="mt-1 text-[24px] font-light tracking-[-0.02em] text-ink">Issues &amp; Data</h1>
          <p className="mt-1 text-[13px] text-graphite">
            Assignment reconciliation and data tools. Routine team work happens in the Team workspace.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/team"
            className="rounded-full border border-line bg-bone px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-bone-raised"
          >
            Open Team workspace
          </Link>
          {([
            { key: 'issues', label: `Issues & Data${openIssues ? ` (${openIssues})` : ''}` },
            { key: 'data', label: 'Data' },
          ] as Array<{ key: Tab; label: string }>).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              aria-pressed={tab === item.key}
              className={cn(
                'rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors',
                tab === item.key ? 'border-line bg-bone text-ink' : 'border-line/70 text-graphite hover:text-ink',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {tab === 'issues' && <IssuesData report={report} isAdmin={isAdmin} profiles={profiles} />}
      {tab === 'data' && <DataManagement profiles={profiles} />}
    </div>
  )
}
