'use client'

import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { DEFAULT_FRESHNESS_POLICY } from '@/lib/upwork-os/freshness'

interface Policy {
  enabled: boolean
  freshMinutes: number
  priorityMinutes: number
  dailyBudget: number | null
  monthlyBudget: number | null
}

/**
 * Configurable company policy: the rapid-application window and internal
 * Connects budgets. Budgets are Relay-side accounting limits — Upwork does not
 * provide an organizational spend cap.
 */
export function PolicyPanel({ canEdit }: { canEdit: boolean }) {
  const [policy, setPolicy] = useState<Policy | null>(null)
  const [fresh, setFresh] = useState({ enabled: true, freshMinutes: DEFAULT_FRESHNESS_POLICY.freshMinutes, priorityMinutes: DEFAULT_FRESHNESS_POLICY.priorityMinutes, dailyBudget: '', weeklyBudget: '', monthlyBudget: '', warningPercent: '', approvalThreshold: '' })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch('/api/upwork-os/policy')
        if (!res.ok) return
        const data = await res.json()
        if (cancelled || !data.policy) return
        setPolicy(data.policy)
        setFresh({
          enabled: data.policy.enabled,
          freshMinutes: data.policy.freshMinutes,
          priorityMinutes: data.policy.priorityMinutes,
          dailyBudget: data.policy.dailyBudget?.toString() ?? '',
          weeklyBudget: data.policy.weeklyBudget?.toString() ?? '',
          monthlyBudget: data.policy.monthlyBudget?.toString() ?? '',
          warningPercent: data.policy.warningPercent?.toString() ?? '',
          approvalThreshold: data.policy.approvalThreshold?.toString() ?? '',
        })
      } catch {
        // Policy is a convenience; a load failure must not block the page.
      }
    })()
    return () => { cancelled = true }
  }, [])

  async function save() {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      const res = await fetch('/api/upwork-os/policy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          freshnessEnabled: fresh.enabled,
          freshnessFreshMinutes: Number(fresh.freshMinutes),
          freshnessPriorityMinutes: Number(fresh.priorityMinutes),
          connectsDailyBudget: fresh.dailyBudget === '' ? null : Number(fresh.dailyBudget),
          connectsWeeklyBudget: fresh.weeklyBudget === '' ? null : Number(fresh.weeklyBudget),
          connectsMonthlyBudget: fresh.monthlyBudget === '' ? null : Number(fresh.monthlyBudget),
          connectsWarningPercent: fresh.warningPercent === '' ? null : Number(fresh.warningPercent),
          connectsApprovalThreshold: fresh.approvalThreshold === '' ? null : Number(fresh.approvalThreshold),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Could not save the policy.')
      setPolicy(data.policy)
      setMessage('Policy saved. It applies to the rapid queue and Connects accounting immediately.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save the policy.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-3 space-y-3">
      <p className="text-[13px] text-ops-graphite">
        Jobs posted within {policy?.freshMinutes ?? fresh.freshMinutes} minutes are fresh; {policy?.freshMinutes ?? fresh.freshMinutes}–{policy?.priorityMinutes ?? fresh.priorityMinutes} minutes is priority review; past {policy?.priorityMinutes ?? fresh.priorityMinutes} minutes leaves the rapid queue but is never deleted. A client reply or an invitation keeps a job actionable regardless of age.
      </p>
      {canEdit ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="flex items-center gap-2 rounded-xl bg-ops-surface px-3 py-2.5 ring-1 ring-ops-line">
              <input
                type="checkbox"
                checked={fresh.enabled}
                onChange={(e) => setFresh({ ...fresh, enabled: e.target.checked })}
                className="size-4 accent-ops-ink"
              />
              <span className="text-[12px] text-ops-ink">Freshness policy on</span>
            </label>
            <NumberField label="Fresh minutes" value={fresh.freshMinutes} onChange={(value) => setFresh({ ...fresh, freshMinutes: Number(value) || 0 })} />
            <NumberField label="Priority minutes" value={fresh.priorityMinutes} onChange={(value) => setFresh({ ...fresh, priorityMinutes: Number(value) || 0 })} />
            <NumberField label="Daily Connects budget" value={fresh.dailyBudget} onChange={(value) => setFresh({ ...fresh, dailyBudget: value })} />
            <NumberField label="Weekly Connects budget" value={fresh.weeklyBudget} onChange={(value) => setFresh({ ...fresh, weeklyBudget: value })} />
            <NumberField label="Monthly Connects budget" value={fresh.monthlyBudget} onChange={(value) => setFresh({ ...fresh, monthlyBudget: value })} />
            <NumberField label="Warning %" value={fresh.warningPercent} onChange={(value) => setFresh({ ...fresh, warningPercent: value })} />
            <NumberField label="Approval threshold" value={fresh.approvalThreshold} onChange={(value) => setFresh({ ...fresh, approvalThreshold: value })} />
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void save()}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-full bg-ops-ink px-3.5 py-2 text-[12px] font-medium text-ops-surface transition-transform active:scale-[0.98] disabled:opacity-60"
            >
              <Check className="size-3.5" aria-hidden /> Save policy
            </button>
            {message ? <span className="text-[12px] text-ops-graphite">{message}</span> : null}
          </div>
        </>
      ) : (
        <p className="text-[12px] text-ops-stone">
          Internal Connects budgets: {policy?.dailyBudget != null ? `${policy.dailyBudget}/day` : 'none configured'} · {policy?.monthlyBudget != null ? `${policy.monthlyBudget}/month` : 'none configured'}.
        </p>
      )}
    </div>
  )
}

function NumberField({ label, value, onChange }: { label: string; value: number | string; onChange: (next: string) => void }) {
  return (
    <label className="block">
      <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">{label}</span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputMode="numeric"
        className="mt-1 w-full rounded-xl bg-ops-surface px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
      />
    </label>
  )
}
