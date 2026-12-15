import Link from 'next/link'
import { cn } from 'cn'

export interface OsNavItem {
  key: string
  label: string
  href: string
  count?: number | null
}

/**
 * Upwork Revenue OS section navigation. One authority: this bar is the only
 * Upwork section switcher; the pages themselves never add a second nav.
 */
export function OsNav({ items, active }: { items: OsNavItem[]; active: string }) {
  return (
    <nav aria-label="Upwork sections" className="flex flex-wrap gap-1.5 border-b border-ops-line pb-3">
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          aria-current={item.key === active ? 'page' : undefined}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors',
            item.key === active
              ? 'bg-ops-ink text-ops-surface'
              : 'bg-ops-surface text-ops-graphite ring-1 ring-ops-line hover:text-ops-ink',
          )}
        >
          {item.label}
          {item.count != null && (
            <span className={cn('tabular-nums', item.key === active ? 'text-ops-surface/70' : 'text-ops-stone')}>
              {item.count}
            </span>
          )}
        </Link>
      ))}
    </nav>
  )
}

export function OsPageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string
  title: string
  description?: React.ReactNode
  actions?: React.ReactNode
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-ops-stone">{eyebrow}</p>
        <h1 className="mt-1.5 text-[26px] font-medium leading-tight tracking-[-0.02em] text-ops-ink">{title}</h1>
        {description ? <div className="mt-1 text-[13px] text-ops-graphite">{description}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  )
}
