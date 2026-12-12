import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { requireProductAdmin } from '@/lib/auth/admin-page'
import { V4Panel } from '@/components/v4/primitives'

export const dynamic = 'force-dynamic'

/**
 * Admin → System / Quality: one secondary entry for the engineering and
 * quality tools, so they never sit beside the daily operating surfaces.
 */
export default async function AdminSystemPage() {
  await requireProductAdmin()

  const tools = [
    {
      href: '/admin/health',
      name: 'Release Health',
      body: 'Live operating signals: model traffic, Inbox sends, task throughput, coverage activations and daily active reps.',
    },
    {
      href: '/admin/qa',
      name: 'QA & Trust',
      body: 'Routing agreement, score staleness, thread trust, model comparison, funnel, message and thesis review.',
    },
    {
      href: '/admin/scoring-qa',
      name: 'Scoring QA',
      body: 'Inspect and repair lead scores against the canonical qualification contract.',
    },
    {
      href: '/team/eval',
      name: 'Eval Harness',
      body: 'Score prompt versions against the golden set of real outcomes before rolling them out.',
    },
    {
      href: '/facts',
      name: 'Fact Guardrails',
      body: 'The approved claims draft output may use. Everything else is stripped before a human sees it.',
    },
    {
      href: '/admin/dataset',
      name: 'Dataset',
      body: 'Intelligence samples captured across the funnel for review and training.',
    },
    {
      href: '/admin/training-data',
      name: 'Training Data',
      body: 'Labels, pairwise comparisons and learning health for the scoring models.',
    },
    {
      href: '/admin/ai-usage',
      name: 'AI Usage',
      body: 'Spend, failures and latency from persisted model traces.',
    },
    {
      href: '/admin/providers',
      name: 'Provider Discovery',
      body: 'Prospeo / Snov status, daily credit budgets and the saved searches that feed Fresh Prospects.',
    },
  ]

  return (
    <div className="space-y-6">
      <div>
        <p className="text-mono-medium text-[10px] uppercase tracking-[0.18em] text-stone">Admin / System</p>
        <h1 className="mt-1 text-[24px] font-light tracking-[-0.02em] text-ink">System &amp; quality</h1>
        <p className="mt-1 text-[13px] text-graphite">
          Engineering and quality tooling. These are not daily operating surfaces.
        </p>
      </div>

      <V4Panel padded={false}>
        <ul className="divide-y divide-line/70">
          {tools.map((tool) => (
            <li key={tool.href}>
              <Link
                href={tool.href}
                className="flex items-start gap-4 px-4 py-3 transition-colors hover:bg-bone-raised sm:px-5"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium text-ink">{tool.name}</p>
                  <p className="mt-0.5 text-[12px] leading-relaxed text-graphite">{tool.body}</p>
                </div>
                <ChevronRight className="mt-1 size-4 shrink-0 text-stone" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </V4Panel>
    </div>
  )
}
