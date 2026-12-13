'use client'

/**
 * Bounded communication preferences — the advisory writing guidance recorded
 * from approved flags. Read through the canonical retrieval writer; revoke is
 * the canonical revoke (never a delete). A preference never grants permission.
 */
import { useState } from 'react'
import { V4Chip, V4Empty, V4Panel, V4PanelHeader } from '@/components/v4/primitives'
import { Button } from '@/components/ui/button'
import type { QualityPreferenceView } from '@/lib/quality/directory'

export function QualityPreferences({
  preferences,
  onChanged,
}: {
  preferences: QualityPreferenceView[]
  onChanged: () => void
}) {
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function revoke(id: string) {
    if (!window.confirm('Revoke this preference? It stops guiding future outreach. The row is kept for audit.')) return
    setBusyId(id)
    setError(null)
    try {
      const res = await fetch('/api/team/quality/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'revoke', id }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        throw new Error(body?.error ?? 'Could not revoke the preference.')
      }
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not revoke the preference.')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <V4Panel>
      <V4PanelHeader
        eyebrow="Learning"
        title="Bounded communication preferences"
        hint="Advisory writing guidance from approved flags — never a permission, suppression or identity authority"
        action={<span className="text-[12px] text-stone">{preferences.length} active</span>}
      />
      <div className="mt-4">
        {error && (
          <p role="alert" className="mb-3 rounded-lg bg-status-danger/10 px-3 py-2 text-[13px] text-status-danger">
            {error}
          </p>
        )}
        {preferences.length === 0 ? (
          <V4Empty
            compact
            title="No active preferences"
            body="Approving a flag with a category records one bounded preference here."
          />
        ) : (
          <ul className="space-y-2">
            {preferences.map((preference) => (
              <li
                key={preference.id}
                className="flex flex-wrap items-start gap-3 rounded-xl bg-bone-raised px-4 py-3 ring-1 ring-line/70"
              >
                <V4Chip tone="info" className="mt-0.5">
                  {preference.categoryLabel}
                </V4Chip>
                <p className="min-w-0 flex-1 whitespace-pre-wrap text-[13px] text-ink">{preference.preference}</p>
                <Button
                  size="sm"
                  variant="outline"
                  loading={busyId === preference.id}
                  onClick={() => revoke(preference.id)}
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </V4Panel>
  )
}
