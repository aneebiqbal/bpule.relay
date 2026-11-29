'use client'

/**
 * Admin actions for one profile channel.
 *
 * Delete is a hard delete only when the channel has no history; a channel with
 * identities, leads or tasks is archived instead, so nothing is orphaned.
 * Unarchive brings the channel and its identities back.
 */
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import type { TeamProfileChannelDetail } from '@/lib/team/profiles'

export function useProfileChannelAdmin() {
  const router = useRouter()
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function run(identityId: string, fn: () => Promise<Response>) {
    setPendingId(identityId)
    setError(null)
    try {
      const res = await fn()
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status}).`)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the channel.')
    } finally {
      setPendingId(null)
    }
  }

  function deleteChannel(channel: TeamProfileChannelDetail) {
    if (!channel.profileId) return
    const ok = window.confirm(
      `Delete ${channel.identityName} (${channel.channel})?\n\nA channel with history is archived, not erased, so nothing is lost.`,
    )
    if (!ok) return
    void run(channel.identityId, () =>
      fetch(`/api/profiles/${channel.profileId}`, { method: 'DELETE' }),
    )
  }

  function unarchiveChannel(channel: TeamProfileChannelDetail) {
    if (!channel.profileId) return
    void run(channel.identityId, () =>
      fetch(`/api/profiles/${channel.profileId}/archive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'unarchive' }),
      }),
    )
  }

  return { pendingId, error, deleteChannel, unarchiveChannel }
}
