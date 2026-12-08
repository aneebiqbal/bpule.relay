'use client'

/**
 * Studio brief — list the persona's recurring problems and turn them into one
 * canonical Studio content opportunity through `/api/execution/studio-brief`.
 *
 * The panel is read-only until the button is pressed; the WorkflowActions
 * surface owns the request, the canonical problem ids and the result notice.
 */
import { useState } from 'react'
import { WorkflowActions } from '@/components/execution/workflow-actions'

export interface StudioProblem {
  id: string
  title: string
  description: string | null
}

interface StudioBriefResult {
  opportunityId: string | null
  created: boolean
  title: string | null
}

export function StudioBriefPanel({ problems }: { problems: StudioProblem[] }) {
  const [result, setResult] = useState<StudioBriefResult | null>(null)

  if (problems.length === 0) return null

  return (
    <section aria-label="Studio brief" className="space-y-3 rounded-2xl bg-bone p-4 ring-1 ring-line">
      <div>
        <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-stone">Recurring problems</p>
        <h2 className="mt-1 text-[16px] font-medium text-ink">Create a Studio brief</h2>
        <p className="mt-1 text-[12px] text-graphite">
          Turn recurring market problems into one canonical content opportunity.
        </p>
      </div>

      <ul className="flex flex-col gap-2">
        {problems.map((problem) => (
          <li key={problem.id} className="rounded-lg bg-bone-raised px-3 py-2 ring-1 ring-line">
            <p className="text-[13px] font-medium text-ink">{problem.title}</p>
            {problem.description ? (
              <p className="mt-0.5 text-[12px] text-graphite">{problem.description}</p>
            ) : null}
          </li>
        ))}
      </ul>

      <WorkflowActions
        only={['studio-brief']}
        problemIds={problems.map((problem) => problem.id)}
        onResult={(r) => {
          if (!r.ok || !r.data || typeof r.data !== 'object') return
          const data = r.data as { opportunityId?: string; created?: boolean; brief?: { title?: string } }
          setResult({
            opportunityId: data.opportunityId ?? null,
            created: Boolean(data.created),
            title: data.brief?.title ?? null,
          })
        }}
      />

      {result ? (
        <p className="text-[12px] text-status-success">
          Studio brief {result.created ? 'created' : 'already exists'}
          {result.title ? ` · ${result.title}` : ''}
          {result.opportunityId ? ` · ${result.opportunityId}` : ''}
        </p>
      ) : null}
    </section>
  )
}
