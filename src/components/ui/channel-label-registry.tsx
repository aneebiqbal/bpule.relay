'use client'

/**
 * Publishes the organization's channel registry to every channel badge.
 *
 * Server-rendered markup cannot read the module-level mirror (it is populated
 * in an effect, after hydration), so the registry travels through React context
 * instead. The map is data-only and comes from the canonical activity catalog.
 */
import { createContext, useContext, type ReactNode } from 'react'

const ChannelLabelContext = createContext<Record<string, string>>({})

export function ChannelLabelRegistry({
  labels,
  children,
}: {
  labels: Record<string, string>
  children: ReactNode
}) {
  return <ChannelLabelContext.Provider value={labels}>{children}</ChannelLabelContext.Provider>
}

export function useChannelLabels(): Record<string, string> {
  return useContext(ChannelLabelContext)
}
