'use client'

/**
 * Manual discovery trigger — the scheduled cycle also runs this, but a manager
 * can ask for a fresh pass on demand. Server-side only ever reads permitted
 * keyless sources; nothing is fabricated.
 */
import { useState } from 'react'
import { Button } from '@/components/ui/button'

export function RunDiscoveryButton() {
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function run() {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/opportunities/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxSources: 4, timeoutMs: 12_000, force: true }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(typeof data.error === 'string' ? data.error : 'Discovery failed.')
        return
      }
      const qualified = typeof data.qualified === 'number' ? data.qualified : 0
      setNotice(`Created ${data.dossiersCreated ?? 0} · updated ${data.dossiersUpdated ?? 0} · qualified ${qualified}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex items-center gap-2">
      <Button variant="outline" size="sm" onClick={run} disabled={busy}>
        {busy ? 'Running…' : 'Run discovery'}
      </Button>
      {notice ? <span className="text-xs text-status-success">{notice}</span> : null}
      {error ? <span className="text-xs text-status-danger">{error}</span> : null}
    </div>
  )
}
