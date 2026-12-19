'use client'

/**
 * Ops kit — one presentation language for the management workspaces
 * (Today / Team). Graphite-neutral surfaces, hairline rings, ambient depth and
 * a single restrained accent. Charts are honest: labelled axes, real units,
 * semantic colour, and an accessible equivalent for every graphic.
 */
import { type CSSProperties, type ReactNode } from 'react'
import Link from 'next/link'
import { cn } from 'cn'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

export type OpsTone = 'neutral' | 'accent' | 'cobalt' | 'success' | 'warning' | 'danger'

const TONE_TEXT: Record<OpsTone, string> = {
  neutral: 'text-ops-ink',
  accent: 'text-ops-accent-ink',
  cobalt: 'text-ops-cobalt',
  success: 'text-ops-success',
  warning: 'text-ops-warning',
  danger: 'text-ops-danger',
}

const TONE_FILL: Record<OpsTone, string> = {
  neutral: 'bg-ops-ink',
  accent: 'bg-ops-accent',
  cobalt: 'bg-ops-cobalt',
  success: 'bg-ops-success',
  warning: 'bg-ops-warning',
  danger: 'bg-ops-danger',
}

const TONE_CHIP: Record<OpsTone, string> = {
  neutral: 'bg-ops-surface text-ops-graphite ring-ops-line',
  accent: 'bg-ops-accent/10 text-ops-accent-ink ring-ops-accent/20',
  cobalt: 'bg-ops-cobalt/10 text-ops-cobalt ring-ops-cobalt/20',
  success: 'bg-ops-success/10 text-ops-success ring-ops-success/20',
  warning: 'bg-ops-warning/10 text-ops-warning ring-ops-warning/20',
  danger: 'bg-ops-danger/10 text-ops-danger ring-ops-danger/20',
}

/** Eyebrow — the small tag above a heading. */
export function OpsEyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn('text-[10px] font-medium uppercase tracking-[0.18em] text-ops-stone', className)}>
      {children}
    </p>
  )
}

/** Page header — one identity block and one action row, never a button wall. */
export function OpsPageHeader({
  eyebrow,
  title,
  description,
  meta,
  actions,
  className,
}: {
  eyebrow?: ReactNode
  title: ReactNode
  description?: ReactNode
  meta?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <header className={cn('flex flex-wrap items-start justify-between gap-4', className)}>
      <div className="min-w-0">
        {eyebrow && <OpsEyebrow>{eyebrow}</OpsEyebrow>}
        <h1 className="mt-1.5 text-[26px] font-medium leading-tight tracking-[-0.02em] text-ops-ink">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-ops-graphite">{description}</p>}
        {meta && <div className="mt-2 flex flex-wrap items-center gap-1.5">{meta}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

/** Link tabs on the ops palette. `tabs` carry their own hrefs. */
export function OpsTabs({
  tabs,
  active,
  label,
  className,
}: {
  tabs: Array<{ value: string; label: string; href: string }>
  active: string
  label: string
  className?: string
}) {
  return (
    <nav aria-label={label} className={cn('-mx-1 overflow-x-auto', className)}>
      <div className="flex min-w-max gap-0.5 rounded-lg bg-ops-muted p-0.5 ring-1 ring-ops-line">
        {tabs.map((tab) => {
          const isActive = tab.value === active
          return (
            <Link
              key={tab.value}
              href={tab.href}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40',
                isActive ? 'bg-ops-surface text-ops-ink shadow-sm ring-1 ring-ops-line' : 'text-ops-stone hover:text-ops-ink',
              )}
            >
              {tab.label}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}

/** Double-bezel panel: outer shell + inner core, hairline ring, ambient depth. */
export function OpsPanel({
  children,
  className,
  innerClassName,
  id,
  padded = true,
}: {
  children: ReactNode
  className?: string
  innerClassName?: string
  id?: string
  padded?: boolean
}) {
  return (
    <section
      id={id}
      className={cn(
        'min-w-0 rounded-2xl bg-ops-surface p-1.5 shadow-[0_1px_2px_rgba(16,18,20,0.05),0_10px_30px_-18px_rgba(16,18,20,0.28)] ring-1 ring-ops-line',
        className,
      )}
    >
      <div
        className={cn(
          'min-w-0 rounded-xl bg-ops-surface-2 ring-1 ring-ops-line/70',
          padded && 'p-4 sm:p-5',
          innerClassName,
        )}
      >
        {children}
      </div>
    </section>
  )
}

export function OpsPanelHeader({
  eyebrow,
  title,
  hint,
  action,
  className,
}: {
  eyebrow?: string
  title: ReactNode
  hint?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        {eyebrow && <OpsEyebrow>{eyebrow}</OpsEyebrow>}
        <h2 className={cn('font-medium tracking-[-0.01em] text-ops-ink', eyebrow ? 'mt-1 text-[16px]' : 'text-[16px]')}>
          {title}
        </h2>
        {hint && <div className="mt-0.5 text-[12px] text-ops-stone">{hint}</div>}
      </div>
      {action && <div className="flex min-w-0 flex-wrap items-center gap-2">{action}</div>}
    </div>
  )
}

/** Dense metric band — one surface divided by hairlines, never KPI cards. */
export function OpsStatStrip({
  items,
  columns,
  label,
}: {
  items: Array<{
    key: string
    label: string
    value: ReactNode
    hint?: ReactNode
    delta?: ReactNode
    href?: string
    onClick?: () => void
    tone?: OpsTone
    definition?: string
  }>
  columns?: number
  label?: string
}) {
  const cols = Math.min(items.length, columns ?? items.length)
  const remainder = items.length % cols === 0 ? 0 : cols - (items.length % cols)
  return (
    <div>
      {label && <p className="sr-only">{label}</p>}
      <div
        role="list"
        style={{ '--ops-stat-cols': cols } as CSSProperties}
        className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-ops-line ring-1 ring-ops-line sm:grid-cols-[repeat(var(--ops-stat-cols),minmax(0,1fr))]"
      >
        {items.map((item, index) => {
          const span = index === items.length - 1 && remainder > 0 ? remainder + 1 : 1
          const body = (
            <>
              <p className="truncate text-[11px] text-ops-graphite">{item.label}</p>
              <p
                suppressHydrationWarning
                className={cn(
                  'mt-1.5 text-[24px] font-medium leading-none tracking-tight tabular-nums',
                  item.tone ? TONE_TEXT[item.tone] : 'text-ops-ink',
                )}
              >
                {item.value}
              </p>
              {(item.delta || item.hint) && (
                <div className="mt-1.5 flex items-center gap-1.5">
                  {item.delta && (
                    <span
                      className={cn(
                        'text-[11px] font-medium tabular-nums',
                        item.tone ? TONE_TEXT[item.tone] : 'text-ops-graphite',
                      )}
                    >
                      {item.delta}
                    </span>
                  )}
                  {item.hint && <span className="truncate text-[11px] text-ops-stone">{item.hint}</span>}
                </div>
              )}
            </>
          )
          const shell = cn(
            'min-w-0 bg-ops-surface px-4 py-3 text-left transition-colors',
            (item.href || item.onClick) && 'hover:bg-ops-surface-2 cursor-pointer',
          )
          if (item.href) {
            return (
              <Link
                key={item.key}
                role="listitem"
                href={item.href}
                aria-label={`${item.label}: ${typeof item.value === 'string' || typeof item.value === 'number' ? item.value : ''}`}
                title={item.definition}
                className={shell}
                style={span > 1 ? { gridColumn: `span ${span}` } : undefined}
              >
                {body}
              </Link>
            )
          }
          if (item.onClick) {
            return (
              <div key={item.key} role="listitem" className="min-w-0 bg-ops-surface">
                <button
                  type="button"
                  onClick={item.onClick}
                  title={item.definition}
                  className="block w-full px-4 py-3 text-left transition-colors hover:bg-ops-surface-2"
                  style={span > 1 ? { gridColumn: `span ${span}` } : undefined}
                >
                  {body}
                </button>
              </div>
            )
          }
          return (
            <div
              key={item.key}
              role="listitem"
              title={item.definition}
              className={shell}
              style={span > 1 ? { gridColumn: `span ${span}` } : undefined}
            >
              {body}
            </div>
          )
        })}
        {Array.from({ length: remainder }).map((_, index) => (
          <div key={`ops-stat-filler-${index}`} aria-hidden className="bg-ops-surface" />
        ))}
      </div>
    </div>
  )
}

/** Semantic chip. Colour is never the only signal — always paired with text. */
export function OpsChip({ children, tone = 'neutral', className }: { children: ReactNode; tone?: OpsTone; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-medium ring-1', TONE_CHIP[tone], className)}>
      {children}
    </span>
  )
}

/** Presence / state dot. */
export function OpsDot({ tone, className }: { tone: OpsTone; className?: string }) {
  return <span aria-hidden className={cn('size-1.5 rounded-full', TONE_FILL[tone], className)} />
}

/** Initials avatar with an optional presence dot. */
export function OpsAvatar({
  name,
  size = 'md',
  presence,
  className,
}: {
  name: string
  size?: 'xs' | 'sm' | 'md' | 'lg'
  presence?: OpsTone | null
  className?: string
}) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join('') || '·'
  return (
    <span className={cn('relative inline-flex shrink-0', className)}>
      <span
        aria-hidden
        data-initial={initials}
        className={cn(
          'flex items-center justify-center rounded-full bg-ops-muted font-medium text-ops-graphite ring-1 ring-ops-line before:content-[attr(data-initial)]',
          size === 'xs' && 'size-5 text-[8px]',
          size === 'sm' && 'size-6 text-[9px]',
          size === 'md' && 'size-8 text-[11px]',
          size === 'lg' && 'size-10 text-[13px]',
        )}
      />
      {presence && (
        <span
          aria-hidden
          className={cn(
            'absolute -bottom-0.5 -right-0.5 size-2 rounded-full ring-2 ring-ops-surface',
            TONE_FILL[presence],
          )}
        />
      )}
    </span>
  )
}

/** Thin progress meter with semantic tone. */
export function OpsMeter({
  value,
  max,
  tone = 'neutral',
  className,
  label = 'Progress',
}: {
  value: number
  max: number
  tone?: OpsTone
  className?: string
  label?: string
}) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0
  return (
    <div
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-ops-line/70', className)}
      role="progressbar"
      aria-label={label}
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className={cn('h-full rounded-full transition-[width] duration-500', TONE_FILL[tone])} style={{ width: `${pct}%` }} />
    </div>
  )
}

/** Circular completion ring. */
export function OpsRing({
  value,
  size = 88,
  stroke = 8,
  tone = 'accent',
  children,
  label,
}: {
  value: number
  size?: number
  stroke?: number
  tone?: OpsTone
  children?: ReactNode
  label?: string
}) {
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const pct = Math.min(100, Math.max(0, value))
  const dash = (pct / 100) * circumference
  return (
    <div
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      role="img"
      aria-label={label ?? `${Math.round(pct)} percent`}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={stroke} className="stroke-ops-line" />
        {pct > 0 ? (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${dash} ${circumference - dash}`}
            className={cn('transition-[stroke-dasharray] duration-700', {
              'stroke-ops-accent': tone === 'accent',
              'stroke-ops-cobalt': tone === 'cobalt',
              'stroke-ops-success': tone === 'success',
              'stroke-ops-warning': tone === 'warning',
              'stroke-ops-danger': tone === 'danger',
              'stroke-ops-ink': tone === 'neutral',
            })}
          />
        ) : null}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">{children}</div>
    </div>
  )
}

/** Tiny sparkline for metric deltas. */
export function OpsSparkline({
  points,
  width = 88,
  height = 26,
  tone = 'accent',
  label,
}: {
  points: number[]
  width?: number
  height?: number
  tone?: OpsTone
  label?: string
}) {
  if (points.length < 2) return null
  const max = Math.max(...points)
  const min = Math.min(...points)
  const span = max - min || 1
  const stepX = width / (points.length - 1)
  const path = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${(index * stepX).toFixed(1)},${(height - 3 - ((point - min) / span) * (height - 6)).toFixed(1)}`)
    .join(' ')
  const stroke = {
    accent: 'stroke-ops-accent',
    cobalt: 'stroke-ops-cobalt',
    success: 'stroke-ops-success',
    warning: 'stroke-ops-warning',
    danger: 'stroke-ops-danger',
    neutral: 'stroke-ops-graphite',
  }[tone]
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label ?? 'Trend'}>
      <path d={path} fill="none" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className={stroke} />
    </svg>
  )
}

/** Horizontal comparison bar: label + track + value, with an optional cap marker. */
export function OpsBarRow({
  label,
  value,
  max,
  allocation,
  tone = 'accent',
  valueLabel,
  hint,
  href,
}: {
  label: ReactNode
  value: number
  max: number
  /** Personal allocation / capacity marker drawn as a tick on the track. */
  allocation?: number | null
  tone?: OpsTone
  valueLabel?: ReactNode
  hint?: ReactNode
  href?: string
}) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0
  const allocPct = allocation != null && max > 0 ? Math.min(100, (allocation / max) * 100) : null
  const inner = (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-[13px] font-medium text-ops-ink">{label}</span>
        <span className="shrink-0 text-[13px] tabular-nums text-ops-graphite">
          {valueLabel ?? value}
          {hint && <span className="ml-1.5 text-[11px] text-ops-stone">{hint}</span>}
        </span>
      </div>
      <div className="relative mt-1.5 h-2 overflow-visible rounded-full bg-ops-line/70">
        <div
          className={cn('h-full rounded-full transition-[width] duration-500', TONE_FILL[tone])}
          style={{ width: `${pct}%` }}
        />
        {allocPct != null && (
          <div
            aria-hidden
            className="absolute -top-0.5 h-3 w-0.5 rounded-full bg-ops-ink/60"
            style={{ left: `${allocPct}%` }}
            title={`Allocation ${allocation}`}
          />
        )}
      </div>
    </>
  )
  if (href) {
    return (
      <Link href={href} className="block rounded-lg px-2 py-1.5 transition-colors hover:bg-ops-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40">
        {inner}
      </Link>
    )
  }
  return <div className="px-2 py-1.5">{inner}</div>
}

/** Segmented control for period / view switching. */
export function OpsSegmented<T extends string>({
  options,
  value,
  onChange,
  label,
  size = 'md',
}: {
  options: Array<{ value: T; label: string }>
  value: T
  onChange: (value: T) => void
  label: string
  size?: 'sm' | 'md'
}) {
  return (
    <div className="inline-flex rounded-lg bg-ops-muted p-0.5 ring-1 ring-ops-line" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            'rounded-md font-medium transition-colors',
            size === 'sm' ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-[12px]',
            value === option.value ? 'bg-ops-surface text-ops-ink shadow-sm ring-1 ring-ops-line' : 'text-ops-stone hover:text-ops-ink',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/** Inline all-clear / empty note. */
export function OpsEmpty({ title, body, children }: { title: string; body?: string; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-xl bg-ops-surface/60 px-4 py-3 ring-1 ring-ops-line">
      <span aria-hidden className="size-1.5 rounded-full bg-ops-success" />
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-ops-ink">{title}</p>
        {body && <p className="mt-0.5 text-[12px] text-ops-graphite">{body}</p>}
      </div>
      {children && <div className="ml-auto flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  )
}

/* ── Charts ──────────────────────────────────────────────────────────────── */

export interface OpsChartSeries {
  key: string
  name: string
  color: string
}

const CHART_TOOLTIP_STYLE = {
  fontSize: 11,
  border: '1px solid var(--ops-line)',
  borderRadius: 8,
  background: 'var(--ops-surface)',
  color: 'var(--ops-ink)',
  boxShadow: '0 8px 24px -12px rgba(16,18,20,0.35)',
} as const

/** Stacked activity-over-time chart (hours, days or weeks). */
export function OpsActivityChart({
  data,
  series,
  height = 220,
  yLabel,
  empty,
  onSelect,
}: {
  data: Array<Record<string, string | number>>
  series: OpsChartSeries[]
  height?: number
  yLabel?: string
  empty?: string
  /** Drill-down: called with the selected hour, or null to clear. */
  onSelect?: (hour: number | null) => void
}) {
  if (data.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-ops-line px-3 py-8 text-center text-[13px] text-ops-graphite">
        {empty ?? 'No recorded activity in this window.'}
      </p>
    )
  }
  const total = data.reduce(
    (sum, point) => sum + series.reduce((acc, s) => acc + (Number(point[s.key]) || 0), 0),
    0,
  )
  if (total === 0) {
    return (
      <p className="rounded-lg border border-dashed border-ops-line px-3 py-8 text-center text-[13px] text-ops-graphite">
        {empty ?? 'No recorded activity in this window.'}
      </p>
    )
  }
  return (
    <div>
      <p className="sr-only">
        {`Activity chart, ${total} recorded operations across ${data.length} ${yLabel ?? 'points'}. Series: ${series
          .map((s) => s.name)
          .join(', ')}.`}
      </p>
      <div className="w-full" style={{ height }} role="img" aria-label={`Activity chart: ${total} operations`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -18 }} barCategoryGap="28%">
            <CartesianGrid strokeDasharray="3 3" stroke="var(--ops-line)" vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 10, fill: 'var(--ops-stone)' }}
              axisLine={false}
              tickLine={false}
              interval="preserveStartEnd"
              minTickGap={24}
            />
            <YAxis
              allowDecimals={false}
              tick={{ fontSize: 10, fill: 'var(--ops-stone)' }}
              axisLine={false}
              tickLine={false}
              label={yLabel ? { value: yLabel, angle: -90, position: 'insideLeft', fontSize: 10, fill: 'var(--ops-stone)' } : undefined}
            />
            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} cursor={{ fill: 'var(--ops-line)', opacity: 0.4 }} />
            {series.map((s) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.name}
                stackId="a"
                fill={s.color}
                radius={s.key === series[series.length - 1].key ? [2, 2, 0, 0] : [0, 0, 0, 0]}
                onClick={(entry) => {
                  const hour = Number((entry as unknown as Record<string, unknown>)?.hour)
                  onSelect?.(Number.isFinite(hour) ? hour : null)
                }}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <ul className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        {series.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5 text-[11px] text-ops-graphite">
            <span aria-hidden className="size-2 rounded-full" style={{ background: s.color }} />
            {s.name}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Single-series column chart (channel / category performance). */
export function OpsColumnChart({
  data,
  dataKey,
  color,
  height = 200,
  label,
  empty,
}: {
  data: Array<Record<string, string | number>>
  dataKey: string
  color: string
  height?: number
  label: string
  empty?: string
}) {
  if (data.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-ops-line px-3 py-8 text-center text-[13px] text-ops-graphite">
        {empty ?? 'No data in this window.'}
      </p>
    )
  }
  return (
    <div>
      <p className="sr-only">{label}</p>
      <div className="w-full" style={{ height }} role="img" aria-label={label}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, bottom: 0, left: 8 }} barCategoryGap="22%">
            <CartesianGrid strokeDasharray="3 3" stroke="var(--ops-line)" horizontal={false} />
            <XAxis type="number" hide />
            <YAxis
              type="category"
              dataKey="label"
              width={88}
              tick={{ fontSize: 11, fill: 'var(--ops-graphite)' }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} cursor={{ fill: 'var(--ops-line)', opacity: 0.4 }} />
            <Bar dataKey={dataKey} fill={color} radius={[0, 2, 2, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

/** Stage progression — counts per commercial stage, never a fabricated funnel. */
export function OpsStages({
  stages,
  label,
}: {
  stages: Array<{ label: string; value: number; tone?: OpsTone }>
  label: string
}) {
  const max = Math.max(1, ...stages.map((s) => s.value))
  return (
    <div>
      <p className="sr-only">{label}</p>
      <ul className="space-y-2">
        {stages.map((stage) => (
          <li key={stage.label} className="grid grid-cols-[minmax(0,110px)_minmax(0,1fr)_auto] items-center gap-3">
            <span className="truncate text-[12px] text-ops-graphite">{stage.label}</span>
            <span className="h-2 overflow-hidden rounded-full bg-ops-line/70">
              <span
                className={cn('block h-full rounded-full', TONE_FILL[stage.tone ?? 'neutral'])}
                style={{ width: `${(stage.value / max) * 100}%` }}
              />
            </span>
            <span className="text-[12px] tabular-nums text-ops-ink">{stage.value}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Deterministic cell colour for coverage states. */
export function OpsCoverageCell({ status }: { status: 'COVERED' | 'BACKUP_ACTIVE' | 'AT_RISK' | 'UNCOVERED' | 'NONE' }) {
  if (status === 'NONE') return <span aria-hidden className="block size-2.5 rounded-sm bg-ops-line/60" />
  const map: Record<string, string> = {
    COVERED: 'bg-ops-success',
    BACKUP_ACTIVE: 'bg-ops-cobalt',
    AT_RISK: 'bg-ops-warning',
    UNCOVERED: 'bg-ops-danger',
  }
  return <span aria-hidden className={cn('block size-2.5 rounded-sm', map[status])} />
}

export function OpsCellGlyph({
  repId,
  profile,
}: {
  repId: string | null
  profile: { primaryRepId: string | null; backupRepIds: string[]; operatorRepIds?: string[] }
}) {
  if (profile.primaryRepId && profile.primaryRepId === repId) {
    return (
      <span className="flex size-5 items-center justify-center rounded-full bg-ops-accent/15 text-[9px] font-bold text-ops-accent-ink ring-1 ring-ops-accent/25">
        P
        <span className="sr-only">Primary operator</span>
      </span>
    )
  }
  if (profile.backupRepIds.includes(repId ?? '')) {
    return (
      <span className="flex size-5 items-center justify-center rounded-full bg-ops-cobalt/10 text-[9px] font-bold text-ops-cobalt ring-1 ring-ops-cobalt/25">
        B
        <span className="sr-only">Backup operator</span>
      </span>
    )
  }
  if (profile.operatorRepIds?.includes(repId ?? '')) {
    return (
      <span className="flex size-5 items-center justify-center">
        <span aria-hidden className="size-1.5 rounded-full bg-ops-success" />
        <span className="sr-only">Operator</span>
      </span>
    )
  }
  return <span aria-hidden className="size-5" />
}
