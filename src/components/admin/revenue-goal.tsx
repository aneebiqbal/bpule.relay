'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Save } from 'lucide-react'
import { COMMERCIAL_CURRENCIES } from '@/lib/revenue/service'

/**
 * The company revenue goal used by Reports → Business performance. One control,
 * stored on organizations.settings; clearing the amount removes the goal.
 */
export function RevenueGoal({ initial }: { initial: { amount: number | null; currency: string | null } }) {
  const router = useRouter()
  const [amount, setAmount] = useState(initial.amount === null ? '' : String(initial.amount))
  const [currency, setCurrency] = useState(initial.currency ?? 'USD')
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)

  const parsed = amount.trim() === '' ? null : Number(amount)
  const invalid = amount.trim() !== '' && (!Number.isFinite(parsed) || parsed! < 0)

  async function save() {
    if (invalid) {
      setError('Enter a goal of 0 or more, or leave it empty to clear the goal.')
      setState('error')
      return
    }
    setState('saving')
    setError(null)
    try {
      const response = await fetch('/api/admin/revenue-goal', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: amount.trim() === '' ? null : parsed, currency }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) {
        setError(body.error ?? 'Could not save the revenue goal.')
        setState('error')
        return
      }
      setState('saved')
      router.refresh()
    } catch {
      setError('Network error. Nothing was changed.')
      setState('error')
    }
  }

  return (
    <section className="rounded-lg border border-line bg-bone-raised" aria-labelledby="revenue-goal-heading">
      <div className="border-b border-line px-4 py-3">
        <h2 id="revenue-goal-heading" className="text-[13px] font-medium text-ink">
          Company revenue goal
        </h2>
        <p className="mt-0.5 text-[11px] text-graphite">
          Progress against collected revenue in Reports → Business performance.
        </p>
      </div>

      <div className="space-y-4 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-stone">Annual goal amount</span>
            <input
              type="number"
              min={0}
              inputMode="decimal"
              value={amount}
              onChange={(event) => {
                setAmount(event.target.value)
                setState('idle')
              }}
              placeholder="No goal configured"
              className="mt-1 min-h-11 w-full rounded-md border border-line bg-bone px-2.5 py-1.5 text-[13px] text-ink"
              aria-describedby="revenue-goal-hint"
            />
          </label>
          <label className="block">
            <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-stone">Currency</span>
            <select
              value={currency}
              onChange={(event) => {
                setCurrency(event.target.value)
                setState('idle')
              }}
              className="mt-1 min-h-11 w-full rounded-md border border-line bg-bone px-2.5 py-1.5 text-[13px] text-ink"
            >
              {COMMERCIAL_CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>
        </div>
        <span id="revenue-goal-hint" className="block text-[11px] text-stone">
          Leave the amount empty to clear the goal. Collected revenue is measured from recorded client contracts.
        </span>

        {error && (
          <p className="rounded-md border border-status-danger/30 bg-status-danger/[0.04] px-3 py-2 text-[12px] text-status-danger" role="alert">
            {error}
          </p>
        )}

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={save}
            disabled={state === 'saving' || invalid}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid transition-transform active:scale-[0.98] disabled:opacity-60"
          >
            <Save className="size-3.5" aria-hidden="true" />
            {state === 'saving' ? 'Saving…' : 'Save revenue goal'}
          </button>
          <span aria-live="polite" className="text-[12px] text-graphite">
            {state === 'saved' ? 'Saved. Reports shows collected revenue against this goal.' : ''}
          </span>
        </div>
      </div>
    </section>
  )
}
