'use client'

import { useEffect, useState } from 'react'
import { Check, Plus } from 'lucide-react'

interface Budget {
  profileId: string
  dailyBudget: number | null
  weeklyBudget: number | null
  monthlyBudget: number | null
}

interface Exception {
  id: string
  profileId: string | null
  reason: string
  amount: number | null
  expiresAt: string | null
  createdAt: string
}

interface Props {
  profiles: Array<{ id: string; name: string }>
}

/**
 * Internal Connects controls. Budgets and exceptions are Relay-side accounting:
 * Relay never purchases Connects and cannot block external Upwork spend.
 */
export function ConnectsControls({ profiles }: Props) {
  const [budgets, setBudgets] = useState<Budget[]>([])
  const [exceptions, setExceptions] = useState<Exception[]>([])
  const [profileId, setProfileId] = useState('')
  const [daily, setDaily] = useState('')
  const [weekly, setWeekly] = useState('')
  const [monthly, setMonthly] = useState('')
  const [reason, setReason] = useState('')
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function load() {
    try {
      const [b, e] = await Promise.all([
        fetch('/api/upwork-os/connects/budgets').then((r) => (r.ok ? r.json() : { budgets: [] })),
        fetch('/api/upwork-os/connects/exceptions').then((r) => (r.ok ? r.json() : { exceptions: [] })),
      ])
      setBudgets(b.budgets ?? [])
      setExceptions(e.exceptions ?? [])
    } catch {
      // Controls are advisory; a load failure must not block the page.
    }
  }

  useEffect(() => { void load() }, [])

  async function saveBudget() {
    if (busy || !profileId) return
    setBusy(true)
    setMessage(null)
    try {
      const res = await fetch('/api/upwork-os/connects/budgets', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId,
          dailyBudget: daily === '' ? null : Number(daily),
          weeklyBudget: weekly === '' ? null : Number(weekly),
          monthlyBudget: monthly === '' ? null : Number(monthly),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Could not save the budget.')
      setBudgets(data.budgets ?? [])
      setMessage('Profile budget saved. It is an internal accounting limit.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save the budget.')
    } finally {
      setBusy(false)
    }
  }

  async function addException() {
    if (busy || !reason.trim()) return
    setBusy(true)
    setMessage(null)
    try {
      const res = await fetch('/api/upwork-os/connects/exceptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId: profileId || undefined, reason, amount: amount === '' ? undefined : Number(amount) }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Could not record the exception.')
      setExceptions(data.exceptions ?? [])
      setReason('')
      setAmount('')
      setMessage('Exception recorded. It authorizes internal work; it does not spend Connects.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not record the exception.')
    } finally {
      setBusy(false)
    }
  }

  const budgetFor = (id: string) => budgets.find((row) => row.profileId === id)

  return (
    <div className="space-y-4">
      {message ? <p role="status" className="rounded-xl bg-ops-cobalt/5 px-3.5 py-2.5 text-[12px] text-ops-cobalt ring-1 ring-ops-cobalt/20">{message}</p> : null}

      <div className="rounded-xl bg-ops-surface px-3.5 py-3 ring-1 ring-ops-line">
        <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Profile budget</p>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="block">
            <span className="text-[10px] text-ops-stone">Profile</span>
            <select value={profileId} onChange={(e) => setProfileId(e.target.value)} className="mt-1 rounded-xl bg-ops-surface-2 px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line">
              <option value="">Select</option>
              {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
            </select>
          </label>
          <NumberInput label="Daily" value={daily} onChange={setDaily} />
          <NumberInput label="Weekly" value={weekly} onChange={setWeekly} />
          <NumberInput label="Monthly" value={monthly} onChange={setMonthly} />
          <button type="button" onClick={() => void saveBudget()} disabled={busy || !profileId} className="inline-flex items-center gap-1 rounded-full bg-ops-ink px-3 py-2 text-[12px] font-medium text-ops-surface disabled:opacity-60">
            <Check className="size-3" aria-hidden /> Save
          </button>
        </div>
        {budgets.length > 0 && (
          <ul className="mt-3 space-y-1">
            {budgets.map((row) => (
              <li key={row.profileId} className="text-[12px] text-ops-graphite">
                · {(profiles.find((p) => p.id === row.profileId)?.name ?? row.profileId.slice(0, 8))} — {row.dailyBudget ?? '—'}/{row.weeklyBudget ?? '—'}/{row.monthlyBudget ?? '—'} day/week/month
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-xl bg-ops-surface px-3.5 py-3 ring-1 ring-ops-line">
        <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Authorized exception</p>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="block">
            <span className="text-[10px] text-ops-stone">Profile (optional)</span>
            <select value={profileId} onChange={(e) => setProfileId(e.target.value)} className="mt-1 rounded-xl bg-ops-surface-2 px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line">
              <option value="">Any</option>
              {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="text-[10px] text-ops-stone">Amount (optional)</span>
            <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" className="mt-1 w-28 rounded-xl bg-ops-surface-2 px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line" />
          </label>
          <label className="block flex-1 min-w-[200px]">
            <span className="text-[10px] text-ops-stone">Reason</span>
            <input value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full rounded-xl bg-ops-surface-2 px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line" />
          </label>
          <button type="button" onClick={() => void addException()} disabled={busy || !reason.trim()} className="inline-flex items-center gap-1 rounded-full bg-ops-ink px-3 py-2 text-[12px] font-medium text-ops-surface disabled:opacity-60">
            <Plus className="size-3" aria-hidden /> Record
          </button>
        </div>
        {exceptions.length > 0 && (
          <ul className="mt-3 space-y-1">
            {exceptions.map((row) => (
              <li key={row.id} className="text-[12px] text-ops-graphite">
                · {row.reason} {row.amount != null ? `(${row.amount} Connects)` : ''} · {new Date(row.createdAt).toLocaleDateString()}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

function NumberInput({ label, value, onChange }: { label: string; value: string; onChange: (next: string) => void }) {
  return (
    <label className="block">
      <span className="text-[10px] text-ops-stone">{label}</span>
      <input value={value} onChange={(e) => onChange(e.target.value)} inputMode="numeric" className="mt-1 w-24 rounded-xl bg-ops-surface-2 px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line" />
    </label>
  )
}
