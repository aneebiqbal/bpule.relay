'use client'

/**
 * Relay V4 primitives — the enterprise visual language.
 *
 * One system across every workspace: soft structuralism on a warm bone
 * surface, hairline rings instead of hard borders, ambient depth instead of
 * drop shadows, and a single restrained orange accent. Composition carries
 * hierarchy; nothing here is decorative.
 */
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import Link from 'next/link'
import { AlertTriangle, ArrowRight, Inbox, RefreshCw, X } from 'lucide-react'
import { cn } from 'cn'

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export type V4Tone = 'neutral' | 'danger' | 'warning' | 'success' | 'info'
export type V4Priority = 'critical' | 'high' | 'normal' | 'watch'

const TONE_TEXT: Record<V4Tone, string> = {
  neutral: 'text-ink',
  danger: 'text-status-danger',
  warning: 'text-status-warning',
  success: 'text-status-success',
  info: 'text-cobalt-ink',
}

const TONE_CHIP: Record<V4Tone, string> = {
  neutral: 'bg-bone text-graphite ring-line',
  danger: 'bg-status-danger/10 text-status-danger ring-status-danger/20',
  warning: 'bg-status-warning/10 text-status-warning ring-status-warning/20',
  success: 'bg-status-success/10 text-status-success ring-status-success/20',
  info: 'bg-cobalt/10 text-cobalt-ink ring-cobalt/20',
}

const PRIORITY_DOT: Record<V4Priority, string> = {
  critical: 'bg-status-danger',
  high: 'bg-status-warning',
  watch: 'bg-cobalt',
  normal: 'bg-stone/50',
}

const PRIORITY_TEXT: Record<V4Priority, string> = {
  critical: 'text-status-danger',
  high: 'text-status-warning',
  watch: 'text-cobalt-ink',
  normal: 'text-graphite',
}

/** Eyebrow label — the small uppercase tag above a heading or panel. */
export function V4Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn('text-[10px] font-medium uppercase tracking-[0.18em] text-stone', className)}>
      {children}
    </p>
  )
}

/**
 * Double-bezel panel: an outer shell with a hairline ring and an inner core.
 * Used for every container so the product reads as one object system.
 */
export function V4Panel({
  children,
  className,
  innerClassName,
  padded = true,
}: {
  children: ReactNode
  className?: string
  innerClassName?: string
  padded?: boolean
}) {
  return (
    <section
      className={cn(
        'rounded-2xl bg-bone p-1.5 shadow-[0_1px_2px_rgba(28,28,26,0.04),0_8px_24px_-12px_rgba(28,28,26,0.12)] ring-1 ring-line',
        className,
      )}
    >
      <div className={cn('rounded-xl bg-bone-raised ring-1 ring-line/70', padded && 'p-4 sm:p-5', innerClassName)}>
        {children}
      </div>
    </section>
  )
}

/** Panel heading row: eyebrow + title on the left, hint/action on the right. */
export function V4PanelHeader({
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
        {eyebrow && <V4Eyebrow>{eyebrow}</V4Eyebrow>}
        <h2 className={cn('font-medium tracking-[-0.01em] text-ink', eyebrow ? 'mt-1 text-[16px]' : 'text-[16px]')}>
          {title}
        </h2>
        {hint && <div className="mt-0.5 text-[12px] text-stone">{hint}</div>}
      </div>
      {action && <div className="flex min-w-0 items-center gap-2">{action}</div>}
    </div>
  )
}

/** Page header — identity, context and the primary action. */

/** Dense stat strip — one surface, hairline dividers, never KPI cards. */
export function V4StatStrip({
  items,
  label,
  columns,
}: {
  items: Array<{
    key: string
    label: string
    value: number | string | null
    hint?: string
    href?: string
    tone?: V4Tone
    /** Plain-language definition + scope, shown as a tooltip. */
    definition?: string
  }>
  label?: string
  /** Desktop column count. Defaults to the item count; pass a smaller number
   *  when the strip sits in a narrow rail. */
  columns?: number
}) {
  return (
    <div>
      {label && <p className="sr-only">{label}</p>}
      {/* One surface divided by hairlines — a metric strip, not a grid of cards.
          The column count is capped so a wide strip in a narrow rail wraps
          instead of crushing every metric into one column. */}
      <div
        role="list"
        style={{ '--stat-cols': Math.min(items.length, columns ?? items.length) } as CSSProperties}
        className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-line ring-1 ring-line sm:grid-cols-3 lg:grid-cols-[repeat(var(--stat-cols),minmax(0,1fr))]"
      >
        {items.map((item) => {
          const body = (
            <>
              <p className="truncate text-[11px] text-graphite">{item.label}</p>
              <p
                suppressHydrationWarning
                className={cn(
                  'mt-1.5 text-[24px] font-medium leading-none tracking-tight tabular-nums',
                  item.tone ? TONE_TEXT[item.tone] : 'text-ink',
                )}
              >
                {item.value == null ? <span className="text-stone">—</span> : item.value}
              </p>
              {item.hint && (
                <p suppressHydrationWarning className="mt-1 truncate text-[11px] text-stone">
                  {item.hint}
                </p>
              )}
            </>
          )
          const shell = cn(
            'min-w-0 bg-bone-raised px-4 py-3 text-left transition-colors',
            item.href && 'hover:bg-bone cursor-pointer',
          )
          if (item.href) {
            return (
              <Link
                key={item.key}
                role="listitem"
                href={item.href}
                aria-label={`${item.label}: ${item.value ?? '—'}`}
                title={item.definition}
                className={shell}
              >
                {body}
              </Link>
            )
          }
          return (
            <div key={item.key} role="listitem" title={item.definition} className={shell}>
              {body}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Semantic status chip. Color is never the only signal — always paired with text. */
export function V4Chip({
  children,
  tone = 'neutral',
  className,
}: {
  children: ReactNode
  tone?: V4Tone
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-medium ring-1',
        TONE_CHIP[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}

/** Priority marker — dot plus label, never color-only. */
export function V4PriorityMark({ priority, label }: { priority: V4Priority; label?: string }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.12em]', PRIORITY_TEXT[priority])}>
      <span className={cn('size-1.5 rounded-full', PRIORITY_DOT[priority])} aria-hidden />
      {label ?? (priority === 'normal' ? 'Normal' : priority)}
    </span>
  )
}

/** Initials avatar derived from the canonical name. */
export function V4Avatar({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'lg' }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
  return (
    <span
      aria-hidden
      data-initial={initials || '·'}
      className={cn(
        // Initials come from a CSS pseudo-element, not a text node: a parent
        // button's aria-label then still matches its visible text (axe
        // label-content-name-mismatch).
        'flex shrink-0 items-center justify-center rounded-full bg-bone font-medium text-ink ring-1 ring-line before:content-[attr(data-initial)]',
        size === 'sm' && 'size-6 text-[9px]',
        size === 'md' && 'size-8 text-[11px]',
        size === 'lg' && 'size-10 text-[13px]',
      )}
    />
  )
}

/** Shape-matched skeleton. */
export function V4Skeleton({ variant = 'row' }: { variant?: 'metric' | 'row' | 'block' | 'panel' }) {
  if (variant === 'metric') return <div className="h-[92px] animate-pulse rounded-xl bg-bone-raised ring-1 ring-line" />
  if (variant === 'block') return <div className="h-40 animate-pulse rounded-xl bg-bone-raised ring-1 ring-line" />
  if (variant === 'panel') return <div className="h-64 animate-pulse rounded-2xl bg-bone-raised ring-1 ring-line" />
  return (
    <div className="animate-pulse px-4 py-3">
      <div className="h-3.5 w-2/5 rounded bg-bone" />
      <div className="mt-2 h-3 w-3/5 rounded bg-bone" />
    </div>
  )
}

/** Section-level degradation — a failed widget never takes the page down. */
export function V4Error({ message, onRetry }: { message?: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-center justify-between gap-3 rounded-xl bg-status-warning/5 px-4 py-3 ring-1 ring-status-warning/20">
      <div className="flex items-center gap-2 text-[13px] text-graphite">
        <AlertTriangle className="size-4 shrink-0 text-status-warning" aria-hidden />
        <span>{message ?? "We couldn't load this section."}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line bg-bone-raised px-2.5 py-1 text-[12px] font-medium text-ink transition-colors hover:bg-bone"
        >
          <RefreshCw className="size-3.5" aria-hidden />
          Retry
        </button>
      )}
    </div>
  )
}

export function V4Empty({
  title,
  body,
  children,
  compact = false,
}: {
  title: string
  body?: string
  children?: ReactNode
  /** Inline "all clear" row for a panel whose empty state should not dominate. */
  compact?: boolean
}) {
  if (compact) {
    return (
      <div className="flex items-center gap-3 rounded-xl bg-bone-raised/50 px-4 py-3 text-left ring-1 ring-line">
        <Inbox className="size-4 shrink-0 text-stone" aria-hidden />
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-ink">{title}</p>
          {body && <p className="mt-0.5 text-[12px] text-graphite">{body}</p>}
        </div>
        {children && <div className="ml-auto flex shrink-0 flex-wrap items-center gap-2">{children}</div>}
      </div>
    )
  }
  return (
    <div className="flex flex-col items-center rounded-xl bg-bone-raised/50 px-6 py-10 text-center ring-1 ring-line">
      <Inbox className="size-6 text-stone" aria-hidden />
      <p className="mt-3 text-[15px] font-medium text-ink">{title}</p>
      {body && <p className="mt-1 max-w-md text-[13px] text-graphite">{body}</p>}
      {children && <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  )
}

/** Contextual side drawer — record inspection without leaving the working list. */
export function V4Drawer({
  open,
  onClose,
  title,
  children,
  width = 'max-w-lg',
}: {
  open: boolean
  onClose: () => void
  title?: ReactNode
  children: ReactNode
  width?: string
}) {
  const panelRef = useRef<HTMLDivElement | null>(null)
  const restoreRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  // Modal behaviour: Escape closes, Tab stays inside, background scroll locks and
  // focus returns to the trigger on close.
  useEffect(() => {
    if (!open) return
    restoreRef.current = document.activeElement as HTMLElement | null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const panel = panelRef.current
    const focusables = () =>
      panel ? Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)) : []
    ;(focusables()[0] ?? panel)?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const items = focusables()
      if (items.length === 0) {
        event.preventDefault()
        panel?.focus()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', onKeyDown, true)
      restoreRef.current?.focus?.()
    }
  }, [open])

  if (!open) return null
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
      <div className="absolute inset-0 bg-ink/25" aria-hidden onClick={onClose} />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={cn(
          'absolute inset-y-0 right-0 flex w-full flex-col bg-bone shadow-[0_24px_64px_-24px_rgba(28,28,26,0.35)] ring-1 ring-line',
          width,
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <div className="min-w-0 flex-1">{title}</div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-bone text-graphite transition-colors hover:bg-bone-raised hover:text-ink"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </div>
    </div>
  )
}

/**
 * Button-in-Button CTA: the loud action with its arrow nested in a circular
 * wrapper. One primary action per context, so this is the only variant.
 */
export function V4ArrowCta({
  children,
  href,
  onClick,
  className,
}: {
  children: ReactNode
  href?: string
  onClick?: () => void
  className?: string
}) {
  const shell = cn(
    'group/cta inline-flex items-center gap-2.5 rounded-full bg-solid py-1.5 pl-4 pr-1.5 text-[13px] font-medium text-on-solid transition-transform active:scale-[0.98]',
    className,
  )
  const inner = (
    <>
      <span>{children}</span>
      <span
        aria-hidden
        className="flex size-7 items-center justify-center rounded-full bg-on-solid/15 transition-transform duration-200 ease-out group-hover/cta:translate-x-0.5"
      >
        <ArrowRight className="size-3.5" />
      </span>
    </>
  )
  if (href) {
    return (
      <Link href={href} className={shell}>
        {inner}
      </Link>
    )
  }
  return (
    <button type="button" onClick={onClick} className={shell}>
      {inner}
    </button>
  )
}

/**
 * GPU-safe scroll entry: transform + opacity + blur only, custom cubic-bezier,
 * honouring reduced motion. `shortcut:` IntersectionObserver threshold 0.12;
 * upgrade to a shared reveal controller if pages need stagger orchestration.
 */
export function V4Reveal({
  children,
  className,
  delay = 0,
}: {
  children: ReactNode
  className?: string
  delay?: number
}) {
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.style.opacity = '1'
      el.style.transform = 'none'
      el.style.filter = 'none'
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          el.style.opacity = '1'
          el.style.transform = 'translate3d(0,0,0)'
          el.style.filter = 'blur(0)'
          io.disconnect()
        }
      },
      { threshold: 0.12 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  return (
    <div
      ref={ref}
      className={className}
      style={{
        opacity: 0,
        transform: 'translate3d(0,24px,0)',
        filter: 'blur(6px)',
        transition: `opacity 800ms cubic-bezier(0.22,1,0.36,1) ${delay}ms, transform 800ms cubic-bezier(0.22,1,0.36,1) ${delay}ms, filter 800ms cubic-bezier(0.22,1,0.36,1) ${delay}ms`,
        willChange: 'opacity, transform, filter',
      }}
    >
      {children}
    </div>
  )
}
