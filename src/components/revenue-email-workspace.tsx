'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'

type TabKey = 'DISCOVER' | 'TO_SEND' | 'DRAFTS' | 'WAITING' | 'REPLIES' | 'FAILED'

interface WorkspaceLead {
  id: string
  company: string
  contactName: string | null
  contactPoints: number
}

interface WorkspaceCounts {
  discovered: number
  qualified: number
  prepared: number
  approved: number
  confirmedSent: number
  replies: number
  failed: number
}

interface WorkspaceState {
  tabs: Record<TabKey, Array<{
    id: string
    kind: 'draft' | 'message'
    leadId: string
    company: string
    contactName: string | null
    identityName: string
    status: string
    subject: string | null
    updatedAt: string
    blockedReason?: string | null
  }>>
  summary: Record<TabKey, number>
  /** False when the rep has no sending identity, so the queue is structurally empty. */
  configured: boolean
  leads: WorkspaceLead[]
  counts: WorkspaceCounts
}

const TAB_ORDER: TabKey[] = ['DISCOVER', 'TO_SEND', 'DRAFTS', 'WAITING', 'REPLIES', 'FAILED']

function tabLabel(tab: TabKey): string {
  switch (tab) {
    case 'DISCOVER':
      return 'DISCOVER'
    case 'TO_SEND':
      return 'TO SEND'
    case 'DRAFTS':
      return 'DRAFTS'
    case 'WAITING':
      return 'WAITING'
    case 'REPLIES':
      return 'REPLIES'
    case 'FAILED':
      return 'FAILED'
  }
}

const EMPTY_COUNTS: WorkspaceCounts = {
  discovered: 0,
  qualified: 0,
  prepared: 0,
  approved: 0,
  confirmedSent: 0,
  replies: 0,
  failed: 0,
}

export function RevenueEmailWorkspace() {
  const [activeTab, setActiveTab] = useState<TabKey>('TO_SEND')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [state, setState] = useState<WorkspaceState>({
    tabs: { DISCOVER: [], TO_SEND: [], DRAFTS: [], WAITING: [], REPLIES: [], FAILED: [] },
    summary: { DISCOVER: 0, TO_SEND: 0, DRAFTS: 0, WAITING: 0, REPLIES: 0, FAILED: 0 },
    configured: true,
    leads: [],
    counts: EMPTY_COUNTS,
  })

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/revenue/email')
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Failed to load email workspace.')
      setState(data as WorkspaceState)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load email workspace.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const rows = useMemo(() => state.tabs[activeTab] ?? [], [activeTab, state])
  const counts = state.counts ?? EMPTY_COUNTS
  if (!state.configured) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-ink">Revenue Email</h1>
            <p className="text-sm text-graphite">Execution queue for prepared outreach, replies, and delivery exceptions.</p>
          </div>
        </div>
        <div className="rounded-xl border border-dashed border-line bg-bone-raised px-4 py-10 text-center">
          <p className="text-[13px] font-medium text-ink">No sending identity connected</p>
          <p className="mx-auto mt-1 max-w-md text-[12px] text-graphite">
            Revenue Email works from prepared drafts and delivered messages on a sending profile.
            Connect a profile to a rep in Work Setup, then prepare outreach to fill this queue.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Link href="/admin/targets">
              <Button variant="orange" size="sm">Open Work Setup</Button>
            </Link>
            <Link href="/team/profiles">
              <Button variant="outline" size="sm">Manage profiles</Button>
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Revenue Email</h1>
          <p className="text-sm text-graphite">Execution queue for prepared outreach, replies, and delivery exceptions.</p>
        </div>
        <Link href="/leads">
          <Button variant="outline" size="sm">Open leads</Button>
        </Link>
      </div>

      <div className="flex flex-wrap gap-2">
        {TAB_ORDER.map((tab) => {
          const active = activeTab === tab
          return (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={active
                ? 'rounded-md bg-solid px-3 py-1.5 text-xs font-medium text-on-solid'
                : 'rounded-md border border-line px-3 py-1.5 text-xs font-medium text-graphite hover:text-ink'}
            >
              {tabLabel(tab)} {state.summary[tab] ? `(${state.summary[tab]})` : ''}
            </button>
          )
        })}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7" aria-label="Email execution funnel">
        {([
          ['Discovered', counts.discovered],
          ['Qualified', counts.qualified],
          ['Prepared', counts.prepared],
          ['Approved', counts.approved],
          ['Confirmed sent', counts.confirmedSent],
          ['Replies', counts.replies],
          ['Failed', counts.failed],
        ] as Array<[string, number]>).map(([label, value]) => (
          <div key={label} className="rounded-lg border border-line bg-bone-raised px-3 py-2">
            <p className="text-[10px] font-medium uppercase tracking-wide text-stone">{label}</p>
            <p className="mt-0.5 text-lg font-semibold tabular-nums text-ink">{value}</p>
          </div>
        ))}
      </div>
      <p className="text-[11px] text-stone">
        Prepared is not sent. Only a confirmed send counts as a send; replies are inbound and stay separate.
      </p>

      {activeTab === 'DISCOVER' ? <DiscoverContacts leads={state.leads} onSaved={load} /> : null}

      {loading && <p className="text-sm text-graphite">Loading email queue...</p>}
      {error && <p className="text-sm text-status-danger">{error}</p>}

      {!loading && !error && activeTab !== 'DISCOVER' && rows.length === 0 && (
        <div className="rounded-lg border border-dashed border-line bg-bone-raised p-8 text-center text-sm text-graphite">
          Nothing in {tabLabel(activeTab).toLowerCase()}.
        </div>
      )}

      {!loading && !error && activeTab !== 'DISCOVER' && rows.length > 0 && (
        <div className="space-y-2">
          {rows.map((row) => (
            <div key={`${row.kind}:${row.id}`} className="rounded-lg border border-line bg-bone-raised p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-ink">{row.company}</p>
                  <p className="text-xs text-graphite">
                    {row.contactName ?? 'No contact'} · {row.identityName}
                  </p>
                  {row.subject && <p className="mt-1 text-xs text-ink">Subject: {row.subject}</p>}
                  {row.blockedReason && <p className="mt-1 text-xs text-status-warning">{row.blockedReason}</p>}
                </div>
                <span className="rounded bg-bone px-2 py-1 text-[10px] font-medium text-graphite">{row.status}</span>
              </div>
              <div className="mt-3 flex items-center justify-between">
                <span className="text-[11px] text-stone">{new Date(row.updatedAt).toLocaleString()}</span>
                <Link href={`/leads/${row.leadId}`} className="text-xs font-medium text-cobalt-ink hover:underline">Review Email</Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

interface DiscoveredContact {
  email: string
  source: string
  sourceUrl?: string | null
  confidence?: number | null
  verificationStatus?: string
}

function DiscoverContacts({ leads, onSaved }: { leads: WorkspaceLead[]; onSaved: () => Promise<void> | void }) {
  const [leadId, setLeadId] = useState('')
  const [website, setWebsite] = useState('')
  const [fullName, setFullName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [suggestions, setSuggestions] = useState<DiscoveredContact[]>([])
  const [providerAvailable, setProviderAvailable] = useState<boolean | null>(null)
  const [manualEmail, setManualEmail] = useState('')

  const activeLeadId = leadId || leads[0]?.id || ''
  const selected = leads.find((lead) => lead.id === activeLeadId) ?? null

  async function discover() {
    if (!activeLeadId) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/leads/${activeLeadId}/contacts/discover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ website: website || undefined, fullName: fullName || undefined }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Discovery failed.')
      setSuggestions(data.suggestions ?? [])
      setProviderAvailable(Boolean(data.available))
      if ((data.suggestions ?? []).length === 0) {
        setNotice('No published address found. Capture one manually below — never guess an address.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Discovery failed.')
    } finally {
      setBusy(false)
    }
  }

  async function capture(contact: DiscoveredContact) {
    if (!activeLeadId) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/leads/${activeLeadId}/contacts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'email',
          value: contact.email,
          source: contact.source === 'INFERRED_PATTERN' ? 'INFERRED_PATTERN' : 'PUBLIC_PROFILE',
          sourceUrl: contact.sourceUrl ?? null,
          verificationStatus: contact.verificationStatus ?? 'UNVERIFIED',
          confidence: contact.confidence ?? null,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Could not save the contact.')
      setNotice(`${contact.email} recorded. A valid-looking address is not a verified one.`)
      setSuggestions((list) => list.filter((item) => item.email !== contact.email))
      await onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the contact.')
    } finally {
      setBusy(false)
    }
  }

  async function captureManual() {
    if (!activeLeadId || !manualEmail.trim()) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/leads/${activeLeadId}/contacts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'email', value: manualEmail.trim(), source: 'USER_PROVIDED', verificationStatus: 'UNVERIFIED' }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Could not save the contact.')
      setNotice(`${manualEmail.trim()} recorded as unverified.`)
      setManualEmail('')
      await onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the contact.')
    } finally {
      setBusy(false)
    }
  }

  if (leads.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line bg-bone-raised p-8 text-center text-sm text-graphite">
        No leads on your assigned email identities yet. Pull a lead first, then discover its published contacts here.
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-line bg-bone-raised p-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <label className="block">
            <span className="text-[11px] font-medium text-stone">Lead</span>
            <select
              value={activeLeadId}
              onChange={(event) => { setLeadId(event.target.value); setSuggestions([]); setNotice(null) }}
              className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[12px] text-ink"
            >
              {leads.map((lead) => (
                <option key={lead.id} value={lead.id}>
                  {lead.company}{lead.contactName ? ` · ${lead.contactName}` : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[11px] font-medium text-stone">Company website or context</span>
            <input
              value={website}
              onChange={(event) => setWebsite(event.target.value)}
              placeholder="https://company.com"
              className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[12px] text-ink outline-none"
            />
          </label>
          <label className="block">
            <span className="text-[11px] font-medium text-stone">Contact name (optional)</span>
            <input
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              placeholder="Jane Doe"
              className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[12px] text-ink outline-none"
            />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="orange" size="sm" disabled={busy || !activeLeadId} onClick={discover}>
            Discover contacts
          </Button>
          {providerAvailable === false && (
            <span className="text-[11px] text-stone">No paid provider connected — only published addresses and manual capture are available.</span>
          )}
        </div>
      </div>

      {error && <p className="rounded-lg bg-status-danger/10 px-3 py-2 text-xs text-status-danger">{error}</p>}
      {notice && <p className="rounded-lg bg-bone px-3 py-2 text-xs text-graphite ring-1 ring-line">{notice}</p>}

      {suggestions.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-line">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-[11px] uppercase tracking-wide text-stone">
              <tr>
                <th className="px-4 py-2 font-medium">Address</th>
                <th className="px-4 py-2 font-medium">Provenance</th>
                <th className="px-4 py-2 font-medium">Verification</th>
                <th className="px-4 py-2 font-medium">Discovered</th>
                <th className="px-4 py-2 font-medium"></th>
              </tr>
            </thead>
            <tbody>
              {suggestions.map((contact) => (
                <tr key={contact.email} className="border-b border-line/60 last:border-0">
                  <td className="px-4 py-2 text-ink">{contact.email}</td>
                  <td className="px-4 py-2 text-graphite">
                    {contact.source === 'INFERRED_PATTERN' ? 'Inferred pattern (unverified)' : String(contact.source ?? 'Public profile')}
                  </td>
                  <td className="px-4 py-2">
                    <span className="rounded bg-bone px-2 py-0.5 text-[10px] font-medium text-graphite">
                      {String(contact.verificationStatus ?? 'UNVERIFIED')}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-graphite">{new Date().toLocaleDateString()}</td>
                  <td className="px-4 py-2 text-right">
                    <Button size="xs" variant="outline" disabled={busy} onClick={() => capture(contact)}>Record</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="rounded-lg border border-line bg-bone-raised p-4">
        <p className="text-[13px] font-medium text-ink">Manual capture</p>
        <p className="mt-0.5 text-[11px] text-stone">Enter a published business address you are authorized to use. It is recorded as unverified.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <input
            type="email"
            value={manualEmail}
            onChange={(event) => setManualEmail(event.target.value)}
            placeholder="name@company.com"
            aria-label="Business email address"
            className="h-9 w-64 rounded-md border border-line bg-bone px-2 text-[12px] text-ink outline-none"
          />
          <Button variant="outline" size="sm" disabled={busy || !manualEmail.trim()} onClick={captureManual}>
            Record manually
          </Button>
        </div>
        {selected && (
          <p className="mt-2 text-[11px] text-stone">{selected.contactPoints} contact point(s) already recorded for {selected.company}.</p>
        )}
      </div>
    </div>
  )
}
