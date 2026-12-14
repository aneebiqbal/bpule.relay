import { OpsEyebrow, OpsPanel } from '@/components/ops/kit'

/** Shape-matched Team workspace skeleton — same composition as the real page. */
export default function TeamLoading() {
  return (
    <div className="space-y-5">
      <header className="space-y-2">
        <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-ops-stone">Team</p>
        <div className="h-8 w-64 max-w-full rounded-lg bg-ops-surface ring-1 ring-ops-line" />
        <div className="h-3.5 w-80 max-w-full rounded bg-ops-surface ring-1 ring-ops-line" />
      </header>
      <div className="flex flex-wrap gap-px overflow-hidden rounded-xl bg-ops-line ring-1 ring-ops-line">
        {Array.from({ length: 5 }).map((_, index) => (
          <div key={index} className="min-w-[150px] flex-1 bg-ops-surface px-4 py-3">
            <div className="h-3 w-20 rounded bg-ops-muted" />
            <div className="mt-2 h-6 w-12 rounded bg-ops-muted" />
          </div>
        ))}
      </div>
      <OpsPanel>
        <OpsEyebrow>People</OpsEyebrow>
        <div className="mt-3 h-5 w-40 rounded bg-ops-muted" />
        <div className="mt-4 grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="h-40 animate-pulse rounded-xl bg-ops-surface ring-1 ring-ops-line" />
          ))}
        </div>
      </OpsPanel>
    </div>
  )
}
