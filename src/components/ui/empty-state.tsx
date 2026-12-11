import * as React from "react"
import { cn } from "cn"

interface EmptyStateProps {
  icon?: React.ComponentType<{ className?: string }>
  title: string
  description?: string
  action?: React.ReactNode
  className?: string
  size?: 'default' | 'compact'
}

export function EmptyState({ icon: Icon, title, description, action, className, size = 'default' }: EmptyStateProps) {
  const isCompact = size === 'compact'
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-xl bg-bone-raised/50 text-center ring-1 ring-line",
        isCompact ? "p-6" : "p-10",
        className
      )}
    >
      {Icon && (
        <div className={cn(
          "flex items-center justify-center rounded-full bg-bone ring-1 ring-line",
          isCompact ? "size-9" : "size-12"
        )}>
          <Icon className={cn(isCompact ? "size-4" : "size-5", "text-stone")} />
        </div>
      )}
      <p className={cn("font-medium text-ink", isCompact ? "text-[13px]" : "text-sm")}>{title}</p>
      {description && (
        <p className={cn("max-w-xs text-graphite", isCompact ? "text-[11px]" : "text-[13px]")}>{description}</p>
      )}
      {action && <div className={cn(isCompact ? "mt-1" : "mt-2")}>{action}</div>}
    </div>
  )
}
