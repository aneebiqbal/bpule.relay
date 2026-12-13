'use client'

/**
 * Employee 360 — Schedule & access.
 *
 * Read-only schedule/capacity facts plus the two canonical people writes:
 * availability (`/api/team/availability`) and org role / account status
 * (`/api/team/people`). No second permission or schedule store.
 */
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { V4Drawer, V4Panel, V4PanelHeader } from '@/components/v4/primitives'
import { RepAvailabilityControl } from '@/components/team/rep-availability-control'
import { labelForAvailability, type AvailabilityState } from '@/lib/coverage/engine'
import type { RepCapacityProjection } from '@/lib/execution/capacity-projection'

const ROLE_OPTIONS = ['OWNER', 'ADMIN', 'MANAGER', 'MEMBER'] as const
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function capacityLine(capacity: RepCapacityProjection | null): string {
  if (!capacity || !capacity.configured || capacity.availableMinutes == null) return 'Not configured'
  const hours = Math.floor(capacity.availableMinutes / 60)
  const minutes = Math.round(capacity.availableMinutes % 60)
  const available = `${hours}h${minutes ? ` ${minutes}m` : ''}`
  if (capacity.overloadMinutes > 0) {
    const over = Math.round((capacity.overloadMinutes / 60) * 10) / 10
    return `${available} available · over by ${over}h`
  }
  const planned = Math.round((capacity.plannedMinutes / 60) * 10) / 10
  return `${available} available · ${planned}h planned`
}

export function PersonAccessDialog({
  open,
  onClose,
  repId,
  repName,
  initialRole,
  isActive,
  isOwner,
  canManagePeople,
  isSelf,
  mode = 'access',
  onChanged,
}: {
  open: boolean
  onClose: () => void
  repId: string
  repName: string
  initialRole: string | null
  isActive: boolean
  isOwner: boolean
  canManagePeople: boolean
  /** The signed-in viewer is this person; the canonical API rejects self-service. */
  isSelf: boolean
  /** Focus label only — both modes use the same canonical writers. */
  mode?: 'edit' | 'access'
  onChanged?: () => void
}) {
  const router = useRouter()
  const [role, setRole] = useState(initialRole ?? 'MEMBER')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  async function post(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/team/people', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, repId, ...extra }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not update this person.')
      setNotice(action === 'role' ? 'Role updated.' : action === 'activate' ? 'Account activated.' : 'Account deactivated.')
      onChanged?.()
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update this person.')
    } finally {
      setBusy(null)
    }
  }

  const ownerTarget = role === 'OWNER'
  const roleAllowed = canManagePeople && (!ownerTarget || isOwner)

  return (
    <V4Drawer
      open={open}
      onClose={onClose}
      title={
        <div>
          <p className="text-[15px] font-medium text-ink">
            {mode === 'edit' ? `Edit — ${repName}` : `Manage access — ${repName}`}
          </p>
          <p className="mt-0.5 text-[12px] text-stone">
            Role and account status are the canonical organization record. History is never lost.
          </p>
        </div>
      }
    >
      <div className="space-y-5 px-5 py-4">
        {!canManagePeople ? (
          <p className="rounded-lg border border-line bg-bone px-3 py-2.5 text-[12px] text-graphite">
            Only an owner or admin can change a person&rsquo;s role or account status. You are viewing it read-only.
          </p>
        ) : null}

        <section>
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-stone">Organization role</p>
          <label className="mt-2 block">
            <span className="sr-only">Organization role</span>
            <select
              value={role}
              disabled={!roleAllowed || busy !== null}
              onChange={(event) => setRole(event.target.value)}
              className="h-9 w-full rounded-lg border border-line bg-bone px-3 text-[13px] text-ink disabled:opacity-60"
            >
              {ROLE_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option.charAt(0) + option.slice(1).toLowerCase()}
                </option>
              ))}
            </select>
          </label>
          <p className="mt-1.5 text-[11px] text-stone" role="status">
            {canManagePeople
              ? ownerTarget && !isOwner
                ? 'Only an owner can grant the Owner role.'
                : 'The role decides which management actions this person can perform.'
              : 'Requires an owner or admin.'}
          </p>
          <button
            type="button"
            disabled={!roleAllowed || busy !== null || role === initialRole}
            onClick={() => void post('role', { role })}
            className="mt-2 rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid transition-transform active:scale-[0.98] disabled:opacity-50"
          >
            {busy === 'role' ? 'Saving…' : 'Change role'}
          </button>
        </section>

        <section className="border-t border-line pt-4">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-stone">Account status</p>
          <p className="mt-1.5 text-[13px] text-ink">{isActive ? 'Active' : 'Deactivated'}</p>
          <p className="mt-1 text-[11px] text-stone">
            {isSelf
              ? 'You cannot change your own account status here.'
              : 'Deactivating keeps every historical record and attribution intact.'}
          </p>
          {isSelf ? (
            <button
              type="button"
              disabled
              className="mt-2 rounded-lg border border-line px-3 py-1.5 text-[12px] font-medium text-graphite opacity-50"
            >
              {isActive ? 'Deactivate' : 'Activate'}
            </button>
          ) : (
            <button
              type="button"
              disabled={!canManagePeople || busy !== null}
              onClick={() => void post(isActive ? 'deactivate' : 'activate')}
              className="mt-2 rounded-lg border border-line px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-bone-raised disabled:opacity-50"
            >
              {busy === (isActive ? 'deactivate' : 'activate')
                ? 'Saving…'
                : isActive
                  ? 'Deactivate'
                  : 'Activate'}
            </button>
          )}
        </section>

        {error ? <p role="alert" className="text-[12px] text-status-danger">{error}</p> : null}
        {notice ? <p role="status" className="text-[12px] text-status-success">{notice}</p> : null}
      </div>
    </V4Drawer>
  )
}

export function RepScheduleAccess({
  repId,
  repName,
  policy,
  capacity,
  availability,
  orgRole,
  repRole,
  isActive,
  isOwner,
  canManage,
  isSelf,
}: {
  repId: string
  repName: string
  policy: {
    timezone: string
    workdayStart: string
    workdayEnd: string
    workingDays: number[]
    dailyResetTime: string
    holidays: Array<{ date: string; label?: string }>
  }
  capacity: RepCapacityProjection | null
  availability: AvailabilityState | null
  orgRole: string | null
  repRole: string | null
  isActive: boolean
  isOwner: boolean
  canManage: boolean
  isSelf: boolean
}) {
  const [accessOpen, setAccessOpen] = useState(false)
  const days = [...policy.workingDays].sort((a, b) => a - b).map((day) => DAY_LABELS[day])
  return (
    <div className="space-y-5">
      <V4Panel>
        <V4PanelHeader
          eyebrow="Schedule"
          title="Working days & hours"
          hint={`Org calendar · ${policy.timezone}`}
        />
        <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl bg-bone p-3 ring-1 ring-line/70">
            <dt className="text-[10px] uppercase tracking-[0.12em] text-stone">Working days</dt>
            <dd className="mt-1 text-[13px] text-ink">{days.length > 0 ? days.join(' ') : 'Not set'}</dd>
          </div>
          <div className="rounded-xl bg-bone p-3 ring-1 ring-line/70">
            <dt className="text-[10px] uppercase tracking-[0.12em] text-stone">Hours</dt>
            <dd className="mt-1 text-[13px] tabular-nums text-ink">
              {policy.workdayStart}–{policy.workdayEnd}
            </dd>
          </div>
          <div className="rounded-xl bg-bone p-3 ring-1 ring-line/70">
            <dt className="text-[10px] uppercase tracking-[0.12em] text-stone">Day reset</dt>
            <dd className="mt-1 text-[13px] tabular-nums text-ink">{policy.dailyResetTime}</dd>
          </div>
          <div className="rounded-xl bg-bone p-3 ring-1 ring-line/70">
            <dt className="text-[10px] uppercase tracking-[0.12em] text-stone">Closures</dt>
            <dd className="mt-1 text-[13px] tabular-nums text-ink">{policy.holidays.length}</dd>
          </div>
        </dl>
      </V4Panel>

      <V4Panel>
        <V4PanelHeader
          eyebrow="Capacity"
          title="Today's capacity"
          hint="One canonical projection shared with Work Setup."
        />
        <p className="mt-2 text-[13px] text-graphite">{capacityLine(capacity)}</p>
      </V4Panel>

      <V4Panel>
        <V4PanelHeader
          eyebrow="Availability"
          title="Leave & availability"
          hint="Whether this person is operating today."
        />
        <div className="mt-3">
          {canManage ? (
            <RepAvailabilityControl repId={repId} initial={availability} />
          ) : (
            <p className="text-[13px] text-graphite">
              {availability ? labelForAvailability(availability) : 'No availability recorded'}
            </p>
          )}
        </div>
      </V4Panel>

      <V4Panel>
        <V4PanelHeader
          eyebrow="Access"
          title="Permitted roles & account"
          hint="Canonical organization role; it decides every management action."
          action={
            <button
              type="button"
              onClick={() => setAccessOpen(true)}
              disabled={!canManage}
              className="rounded-lg border border-line px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-bone-raised disabled:opacity-50"
            >
              Manage access
            </button>
          }
        />
        <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl bg-bone p-3 ring-1 ring-line/70">
            <dt className="text-[10px] uppercase tracking-[0.12em] text-stone">Organization role</dt>
            <dd className="mt-1 text-[13px] text-ink">{orgRole ?? repRole ?? 'Rep'}</dd>
          </div>
          <div className="rounded-xl bg-bone p-3 ring-1 ring-line/70">
            <dt className="text-[10px] uppercase tracking-[0.12em] text-stone">Account status</dt>
            <dd className={isActive ? 'mt-1 text-[13px] text-status-success' : 'mt-1 text-[13px] text-status-warning'}>
              {isActive ? 'Active' : 'Deactivated'}
            </dd>
          </div>
        </dl>
        {!canManage ? (
          <p className="mt-2 text-[11px] text-stone">Only an owner or admin can change role or account status.</p>
        ) : null}
      </V4Panel>

      <PersonAccessDialog
        open={accessOpen}
        onClose={() => setAccessOpen(false)}
        repId={repId}
        repName={repName}
        initialRole={orgRole}
        isActive={isActive}
        isOwner={isOwner}
        canManagePeople={canManage}
        isSelf={isSelf}
      />
    </div>
  )
}
