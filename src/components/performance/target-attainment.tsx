import Link from 'next/link'
import { V4Panel, V4PanelHeader, V4Chip } from '@/components/v4/primitives'
import { TARGET_TYPES, type TargetCell, type TargetOwnerRow } from '@/lib/operations/targets'

/**
 * Actual versus eligible targets for one person, straight from the canonical
 * target authority. A lane with no target reads "No target" — it is never
 * drawn as underperforming, and an approved leave / unavailable assignment is
 * not a missed target.
 */
export function TargetAttainment({ row, drillHref }: { row: TargetOwnerRow | null; drillHref: (cell: TargetCell) => string | null }) {
  const cells = row?.cells ?? []
  return (
    <V4Panel>
      <V4PanelHeader
        eyebrow="Targets"
        title="Actual versus eligible"
        hint={row ? 'Executed events only · a lane with no target is not a shortfall' : 'No eligible target lanes for you yet'}
      />
      {cells.length === 0 ? (
        <p className="px-4 py-4 text-[13px] text-graphite sm:px-5">
          No target lanes are assigned to you, so nothing here is scored against a goal.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-line/70">
          {cells.map((cell) => {
            const meta = TARGET_TYPES.find((entry) => entry.type === cell.type)
            const label = meta?.label ?? cell.type
            const href = drillHref(cell)
            const pct = cell.goal && cell.goal > 0 ? Math.min(100, Math.round((cell.progress / cell.goal) * 100)) : null
            return (
              <li key={cell.type} className="px-4 py-3 sm:px-5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-[13px] font-medium text-ink">{label}</span>
                  {cell.status === 'no_target' ? (
                    <V4Chip tone="neutral">No target</V4Chip>
                  ) : (
                    <V4Chip tone={cell.status === 'met' ? 'success' : cell.status === 'at_risk' ? 'warning' : 'neutral'}>
                      {cell.status === 'met' ? 'Met' : cell.status === 'at_risk' ? 'At risk' : 'On track'}
                    </V4Chip>
                  )}
                  <span className="ml-auto text-[12px] tabular-nums text-graphite">
                    <span className="font-medium text-ink">{cell.progress}</span>
                    {cell.goal != null && <span> / {cell.goal}</span>}
                    {pct != null && <span className="ml-1.5 text-stone">{pct}%</span>}
                  </span>
                </div>
                {cell.goal != null && cell.goal > 0 && (
                  <div
                    className="mt-2 h-1.5 overflow-hidden rounded-full bg-bone"
                    role="progressbar"
                    aria-valuenow={pct ?? 0}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`${label} attainment`}
                  >
                    <div
                      className={`h-full rounded-full ${cell.status === 'at_risk' ? 'bg-status-warning' : 'bg-status-success'}`}
                      style={{ width: `${pct ?? 0}%` }}
                    />
                  </div>
                )}
                {href && (
                  <Link href={href} className="mt-1.5 inline-block text-[11px] font-medium text-orange-ink underline-offset-2 hover:underline">
                    Inspect the records →
                  </Link>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </V4Panel>
  )
}
