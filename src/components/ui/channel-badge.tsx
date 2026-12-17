'use client'

import { Globe, Mail, type LucideIcon } from 'lucide-react'
import { cn } from 'cn'
import { channelLabel, normalizeChannel } from '@/lib/profiles/channel'
import { LinkedInMark, UpworkMark } from '@/components/ui/channel-logo'
import { useChannelLabels } from '@/components/ui/channel-label-registry'
import type { RevenueIdentityChannel } from '@/lib/domain/types'

/**
 * The one channel badge. Real brand mark + text, never color alone, and never a
 * raw lowercase channel string — every surface that names a channel renders this.
 */

const CHANNEL_TONE: Record<RevenueIdentityChannel, string> = {
  linkedin: 'bg-cobalt/10 text-cobalt-ink',
  upwork: 'bg-status-success/10 text-status-success',
  email: 'bg-orange/10 text-orange-ink',
  direct_apply: 'bg-cobalt/10 text-cobalt-ink',
  easy_apply: 'bg-cobalt/10 text-cobalt-ink',
  other: 'bg-bone text-graphite',
}

const GENERIC_ICON: Partial<Record<RevenueIdentityChannel, LucideIcon>> = {
  email: Mail,
  other: Globe,
  direct_apply: Globe,
  easy_apply: Globe,
}

function ChannelMark({ channel, className }: { channel: RevenueIdentityChannel; className?: string }) {
  if (channel === 'linkedin') return <LinkedInMark className={className} />
  if (channel === 'upwork') return <UpworkMark className={className} />
  const Icon = GENERIC_ICON[channel] ?? Globe
  return <Icon className={cn(className, 'text-graphite')} aria-hidden="true" />
}

export function ChannelBadge({
  channel,
  channelId,
  label,
  className,
}: {
  channel: string | null | undefined
  /** Canonical channel reference; when the registry holds it, its configured name wins. */
  channelId?: string | null
  /** Registry name for a configured channel; overrides the legacy enum label. */
  label?: string
  className?: string
}) {
  const key = normalizeChannel(channel)
  const registry = useChannelLabels()
  const resolved = label ?? (channelId ? registry[channelId] ?? channelLabel(channelId) : undefined) ?? channelLabel(channel)

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-medium',
        CHANNEL_TONE[key],
        className,
      )}
    >
      <ChannelMark channel={key} className="size-2.5" />
      {resolved}
    </span>
  )
}
