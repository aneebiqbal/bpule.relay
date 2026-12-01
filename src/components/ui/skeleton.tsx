import { cn } from "cn"

interface SkeletonProps {
  className?: string
}

export function Skeleton({ className }: SkeletonProps) {
  return (
    <div
      className={cn("shimmer rounded-md bg-bone-raised", className)}
      aria-hidden="true"
    />
  )
}
