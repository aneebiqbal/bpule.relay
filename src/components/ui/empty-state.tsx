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
        "flex flex-col items-center justify-center gap-2 text-center",
        isCompact ? "srf-dossier p-6" : "srf-dossier p-10",
        className
      )}
    >
      {Icon && (
        <div className={cn(
          "flex items-center justify-center rounded-full",
          isCompact ? "size-9 bg-orange/[0.08]" : "size-12 bg-orange/10"
        )}>
          <Icon className={cn(isCompact ? "size-4" : "size-5", "text-orange-ink")} />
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
