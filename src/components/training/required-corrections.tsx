import Link from 'next/link'
import { V4Panel, V4PanelHeader, V4Chip } from '@/components/v4/primitives'

export interface RequiredCorrection {
  id: string
  title: string
  description: string | null
  dueAt: string | null
  leadId: string | null
}

/**
 * The rep's side of the quality → coaching lifecycle: the correction their
 * manager assigned, what to practise, the deadline, and where to submit it.
 * Completing it happens in the existing curriculum — no second system.
 */
export function RequiredCorrections({ items }: { items: RequiredCorrection[] }) {
  if (items.length === 0) return null
  return (
    <V4Panel>
      <V4PanelHeader
        eyebrow="Coaching"
        title="Your required corrections"
        hint={`${items.length} open · complete the exercise in this programme and submit the correction`}
      />
      <ul className="mt-3 space-y-3">
        {items.map((item) => {
          const exercise = /Required exercise: (d\d-e\d)/.exec(item.description ?? '')?.[1] ?? null
          return (
            <li key={item.id} className="rounded-xl bg-bone px-4 py-3 ring-1 ring-line">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-[13px] font-medium text-ink">{item.title.replace(/^Coach — /, '')}</span>
                {item.dueAt && (
                  <V4Chip tone="warning">
                    Due {new Date(item.dueAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                  </V4Chip>
                )}
              </div>
              {item.description && (
                <p className="mt-1.5 whitespace-pre-line text-[12px] leading-relaxed text-graphite">
                  {item.description}
                </p>
              )}
              <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[12px] font-medium">
                {exercise && (
                  <Link href={`/training#exercise-${exercise}`} className="text-cobalt-ink underline-offset-2 hover:underline">
                    Open the {exercise} exercise →
                  </Link>
                )}
                {item.leadId && (
                  <Link href={`/leads/${item.leadId}`} className="text-stone underline-offset-2 hover:underline">
                    Source lead
                  </Link>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      <p className="mt-3 border-t border-line/70 pt-3 text-[11px] text-stone">
        Your manager verifies the correction against the approved alternative. Nothing here is scored automatically.
      </p>
    </V4Panel>
  )
}
