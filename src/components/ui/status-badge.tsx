import { V4Chip, type V4Tone } from "@/components/v4/primitives"

type StatusVariant = "neutral" | "success" | "warning" | "danger" | "info" | "orange" | "cobalt"

/** One badge language across the product — status is text plus tone, never tone alone. */
const TONE: Record<StatusVariant, V4Tone> = {
  neutral: "neutral",
  success: "success",
  warning: "warning",
  danger: "danger",
  info: "info",
  orange: "warning",
  cobalt: "info",
}

interface StatusBadgeProps {
  status: string
  variant?: StatusVariant
  className?: string
}

export function StatusBadge({ status, variant = "neutral", className }: StatusBadgeProps) {
  return (
    <V4Chip tone={TONE[variant]} className={className}>
      {status}
    </V4Chip>
  )
}
