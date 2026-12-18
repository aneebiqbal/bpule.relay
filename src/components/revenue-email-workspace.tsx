'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'

type TabKey = 'DISCOVER' | 'COMPOSE' | 'TO_SEND' | 'DRAFTS' | 'WAITING' | 'REPLIES' | 'FAILED'

interface WorkspaceLead {
  id: string
  company: string
  contactName: string | null
  revenueIdentityId: string | null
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

const TAB_ORDER: TabKey[] = ['DISCOVER', 'COMPOSE', 'TO_SEND', 'DRAFTS', 'WAITING', 'REPLIES', 'FAILED']

function tabLabel(tab: TabKey): string {
  switch (tab) {
    case 'DISCOVER':
      return 'DISCOVER'
    case 'COMPOSE':
      return 'COMPOSE'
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
    tabs: { DISCOVER: [], COMPOSE: [], TO_SEND: [], DRAFTS: [], WAITING: [], REPLIES: [], FAILED: [] },
    summary: { DISCOVER: 0, COMPOSE: 0, TO_SEND: 0, DRAFTS: 0, WAITING: 0, REPLIES: 0, FAILED: 0 },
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
      {activeTab === 'COMPOSE' ? <EmailComposer leads={state.leads} onSaved={load} /> : null}

      {loading && <p className="text-sm text-graphite">Loading email queue...</p>}
      {error && <p className="text-sm text-status-danger">{error}</p>}

      {!loading && !error && activeTab !== 'DISCOVER' && activeTab !== 'COMPOSE' && rows.length === 0 && (
        <div className="rounded-lg border border-dashed border-line bg-bone-raised p-8 text-center text-sm text-graphite">
          Nothing in {tabLabel(activeTab).toLowerCase()}.
        </div>
      )}

      {!loading && !error && activeTab !== 'DISCOVER' && activeTab !== 'COMPOSE' && rows.length > 0 && (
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

interface AssignedIdentity {
  id: string
  identityName: string | null
  title: string | null
  positioning: string | null
  channel: string
}

interface ComposerContact {
  id: string
  type: string
  value: string
  source: string
  verificationStatus: string
  isPrimary: boolean
}

interface ComposerDraft {
  id: string
  subject: string | null
  body: string | null
  cc: string[]
  bcc: string[]
  draftStatus: string
  isFollowup: boolean
  blockedReason?: string | null
  contactEmail: string | null
  updatedAt: string
}

interface ComposerMessage {
  id: string
  direction: 'OUTBOUND' | 'INBOUND'
  subject: string
  deliveryStatus: string
  createdAt: string
}

interface LeadEmailData {
  lead: {
    company?: string
    contactName?: string | null
    contactTitle?: string | null
    signalEvidence?: string | null
  }
  contacts: ComposerContact[]
  drafts: ComposerDraft[]
  messages: ComposerMessage[]
}

const inputClass = 'mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[12px] text-ink outline-none focus:border-graphite'
const labelClass = 'block text-[11px] font-medium text-stone'

/**
 * First-class email composer. It prepares, edits, saves and confirms sending
 * through the canonical email service — a prepared draft is never counted as a
 * send, and nothing is sent without an explicit confirmation.
 */
function EmailComposer({ leads, onSaved }: { leads: WorkspaceLead[]; onSaved: () => Promise<void> | void }) {
  const [identities, setIdentities] = useState<AssignedIdentity[]>([])
  const [leadId, setLeadId] = useState('')
  const [identityId, setIdentityId] = useState('')
  const [contactPointId, setContactPointId] = useState('')
  const [followup, setFollowup] = useState(false)
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [cc, setCc] = useState('')
  const [bcc, setBcc] = useState('')
  const [draftId, setDraftId] = useState<string | null>(null)
  const [dataState, setDataState] = useState<{ leadId: string; payload: LeadEmailData } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)

  const activeLeadId = leadId || leads[0]?.id || ''
  const selectedLead = leads.find((lead) => lead.id === activeLeadId) ?? null
  // Only show lead data for the lead that fetched it; never a previous lead.
  const data = dataState?.leadId === activeLeadId ? dataState.payload : null
  const emailContacts = (data?.contacts ?? []).filter((contact) => contact.type === 'email')
  const savedDrafts = (data?.drafts ?? []).filter((draft) => draft.draftStatus !== 'SENT')
  const replies = (data?.messages ?? []).filter((message) => message.direction === 'INBOUND')

  // Derived defaults rather than effects: the lead's own identity, else the
  // first assigned one; the lead's primary/verified address, else the first
  // usable one. A load or lead change then cannot cascade renders.
  const effectiveIdentityId = identityId && identities.some((identity) => identity.id === identityId)
    ? identityId
    : selectedLead?.revenueIdentityId ?? identities[0]?.id ?? ''
  const effectiveContactPointId = emailContacts.some((contact) => contact.id === contactPointId)
    ? contactPointId
    : (emailContacts.find((contact) => contact.isPrimary && contact.verificationStatus !== 'INVALID' && contact.verificationStatus !== 'BOUNCED')
      ?? emailContacts.find((contact) => contact.verificationStatus !== 'INVALID' && contact.verificationStatus !== 'BOUNCED')
      ?? emailContacts[0])?.id ?? ''
  const activeContact = emailContacts.find((contact) => contact.id === effectiveContactPointId) ?? null
  const selectedIdentity = identities.find((identity) => identity.id === effectiveIdentityId) ?? null

  useEffect(() => {
    let cancelled = false
    fetch('/api/rep/assigned-profiles')
      .then((res) => res.json())
      .then((payload) => {
        if (cancelled) return
        const list = Array.isArray(payload?.profiles) ? payload.profiles : []
        setIdentities(list.map((row: { identity?: AssignedIdentity }) => row.identity).filter((identity: AssignedIdentity | undefined): identity is AssignedIdentity => Boolean(identity)))
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!activeLeadId) return
    let cancelled = false
    fetch(`/api/leads/${activeLeadId}/email`)
      .then((res) => res.json())
      .then((payload) => { if (!cancelled) setDataState({ leadId: activeLeadId, payload: payload as LeadEmailData }) })
      .catch(() => { if (!cancelled) setDataState(null) })
    return () => { cancelled = true }
  }, [activeLeadId])

  function resetComposer() {
    setSubject('')
    setBody('')
    setCc('')
    setBcc('')
    setDraftId(null)
    setFollowup(false)
    setConfirming(false)
  }

  function selectLead(nextLeadId: string) {
    setLeadId(nextLeadId)
    resetComposer()
    setNotice(null)
    setError(null)
  }

  async function prepare() {
    if (!activeLeadId) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/leads/${activeLeadId}/email/prepare`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          revenueIdentityId: effectiveIdentityId || null,
          contactPointId: effectiveContactPointId || null,
          followup,
          cc: cc || undefined,
          bcc: bcc || undefined,
        }),
      })
      const payload = await res.json()
      if (!res.ok) throw new Error(payload.error ?? 'Draft preparation failed.')
      const draft = payload.draft as ComposerDraft
      setDraftId(draft.id)
      setSubject(draft.subject ?? '')
      setBody(draft.body ?? '')
      setCc((draft.cc ?? []).join(', '))
      setBcc((draft.bcc ?? []).join(', '))
      setConfirming(false)
      setNotice(draft.draftStatus === 'READY'
        ? 'Draft prepared and ready to review. It is not sent yet.'
        : `Draft prepared: ${draft.blockedReason ?? draft.draftStatus}. It is not sent yet.`)
      await onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Draft preparation failed.')
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    if (!activeLeadId || !draftId) {
      setError('Prepare a draft before saving your edits.')
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/leads/${activeLeadId}/email/draft`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draftId, subject, body, cc: cc || undefined, bcc: bcc || undefined }),
      })
      const payload = await res.json()
      if (!res.ok) throw new Error(payload.error ?? 'Could not save the draft.')
      setNotice('Draft saved. It is still not a sent email.')
      await onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the draft.')
    } finally {
      setBusy(false)
    }
  }

  async function send() {
    if (!activeLeadId || !draftId) {
      setError('Prepare a draft before sending.')
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/leads/${activeLeadId}/email/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draftId, subject, body, cc: cc || undefined, bcc: bcc || undefined }),
      })
      const payload = await res.json()
      if (!res.ok) throw new Error(payload.error ?? 'Send failed.')
      setNotice('Sent. This draft is now a confirmed send, not a prepared draft.')
      resetComposer()
      await onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Send failed.')
    } finally {
      setBusy(false)
    }
  }

  function loadDraft(id: string) {
    const draft = (data?.drafts ?? []).find((row) => row.id === id)
    if (!draft) return
    setDraftId(draft.id)
    setSubject(draft.subject ?? '')
    setBody(draft.body ?? '')
    setCc((draft.cc ?? []).join(', '))
    setBcc((draft.bcc ?? []).join(', '))
    setFollowup(draft.isFollowup)
    setConfirming(false)
    setError(null)
    setNotice('Draft loaded. Editing it does not send it.')
  }

  if (leads.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line bg-bone-raised p-8 text-center text-sm text-graphite">
        No leads are assigned to your email identities yet. Pull a lead on one of those identities, then compose here.
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-line bg-bone-raised p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[13px] font-medium text-ink">Compose email</p>
            <p className="mt-0.5 text-[11px] text-stone">
              Prepare with AI, edit, save, then confirm. Nothing sends automatically.
            </p>
          </div>
          <span className="rounded-full px-3 py-1 text-[10px] uppercase tracking-[0.2em] text-stone ring-1 ring-line">Email / Compose</span>
        </div>

        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          <label className="block">
            <span className={labelClass}>Lead</span>
            <select value={activeLeadId} onChange={(event) => selectLead(event.target.value)} className={inputClass}>
              {leads.map((lead) => (
                <option key={lead.id} value={lead.id}>
                  {lead.company}{lead.contactName ? ` · ${lead.contactName}` : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={labelClass}>From — professional identity</span>
            <select value={effectiveIdentityId} onChange={(event) => setIdentityId(event.target.value)} className={inputClass}>
              {identities.length === 0 && <option value="">No identity assigned</option>}
              {identities.map((identity) => (
                <option key={identity.id} value={identity.id}>
                  {identity.identityName ?? identity.id}{identity.channel ? ` · ${identity.channel}` : ''}
                </option>
              ))}
            </select>
          </label>
        </div>

        {selectedIdentity && (
          <div className="mt-3 rounded-md bg-bone px-3 py-2 ring-1 ring-line">
            <p className="text-[11px] text-graphite">
              {selectedIdentity.title ?? 'No title'}{selectedIdentity.positioning ? ` — ${selectedIdentity.positioning}` : ''}
            </p>
          </div>
        )}

        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <label className="block">
            <span className={labelClass}>To</span>
            {emailContacts.length === 0 ? (
              <p className="mt-1 text-[11px] text-stone">No email contact on file. Discover one on the Discover tab first.</p>
            ) : (
              <select value={effectiveContactPointId} onChange={(event) => setContactPointId(event.target.value)} className={inputClass}>
                {emailContacts.map((contact) => (
                  <option key={contact.id} value={contact.id}>
                    {contact.value} — {contact.verificationStatus.toLowerCase()}{contact.isPrimary ? ' · primary' : ''}
                  </option>
                ))}
              </select>
            )}
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className={labelClass}>Cc</span>
              <input value={cc} onChange={(event) => setCc(event.target.value)} placeholder="name@company.com" className={inputClass} />
            </label>
            <label className="block">
              <span className={labelClass}>Bcc</span>
              <input value={bcc} onChange={(event) => setBcc(event.target.value)} placeholder="name@company.com" className={inputClass} />
            </label>
          </div>
        </div>

        {activeContact && (
          <p className="mt-2 text-[11px] text-stone">
            Recipient verification: {activeContact.verificationStatus.toLowerCase()}
            {activeContact.source === 'INFERRED_PATTERN' ? ' (inferred pattern — never sendable until verified)' : ''}.
          </p>
        )}
      </div>

      {selectedLead && (
        <div className="rounded-lg border border-line bg-bone-raised p-4">
          <p className="text-[11px] font-medium uppercase tracking-wide text-stone">Company context</p>
          <p className="mt-1 text-[13px] text-ink">{selectedLead.company}</p>
          {data?.lead?.signalEvidence && (
            <p className="mt-1 line-clamp-3 text-[12px] text-graphite">{data.lead.signalEvidence}</p>
          )}
        </div>
      )}

      <div className="rounded-lg border border-line bg-bone-raised p-4">
        <label className="block">
          <span className={labelClass}>Subject</span>
          <input value={subject} onChange={(event) => setSubject(event.target.value)} className={inputClass} />
        </label>
        <label className="mt-3 block">
          <span className={labelClass}>Body</span>
          <textarea
            value={body}
            onChange={(event) => setBody(event.target.value)}
            rows={9}
            className="mt-1 w-full rounded-md border border-line bg-bone px-3 py-2 text-[12px] leading-relaxed text-ink outline-none focus:border-graphite"
          />
        </label>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-[12px] text-graphite">
            <input type="checkbox" checked={followup} onChange={(event) => setFollowup(event.target.checked)} />
            Prepare as follow-up
          </label>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button variant="orange" size="sm" disabled={busy || !activeLeadId} onClick={prepare}>
            Prepare with AI
          </Button>
          <Button variant="outline" size="sm" disabled={busy || !draftId} onClick={save}>
            Save draft
          </Button>
          {confirming ? (
            <>
              <Button variant="orange" size="sm" disabled={busy || !draftId} onClick={send}>
                Confirm send
              </Button>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirming(false)}>
                Cancel
              </Button>
            </>
          ) : (
            <Button variant="outline" size="sm" disabled={busy || !draftId} onClick={() => setConfirming(true)}>
              Send...
            </Button>
          )}
          {draftId && <span className="text-[11px] text-stone">Draft prepared — not sent.</span>}
        </div>

        {error && <p className="mt-3 rounded-lg bg-status-danger/10 px-3 py-2 text-xs text-status-danger">{error}</p>}
        {notice && <p className="mt-3 rounded-lg bg-bone px-3 py-2 text-xs text-graphite ring-1 ring-line">{notice}</p>}
        <p className="mt-3 text-[11px] text-stone">
          Sending uses the mailbox connected to the selected identity in Work Setup. A prepared draft is never counted as a sent email.
        </p>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-lg border border-line bg-bone-raised p-4">
          <p className="text-[11px] font-medium uppercase tracking-wide text-stone">Saved drafts for this lead</p>
          {savedDrafts.length === 0 ? (
            <p className="mt-1 text-[12px] text-graphite">No saved drafts.</p>
          ) : (
            <ul className="mt-2 space-y-1">
              {savedDrafts.map((draft) => (
                <li key={draft.id} className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="truncate text-graphite">{draft.subject ?? '(no subject)'}{draft.isFollowup ? ' · follow-up' : ''}</span>
                  <Button size="xs" variant="outline" onClick={() => loadDraft(draft.id)}>Load</Button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="rounded-lg border border-line bg-bone-raised p-4">
          <p className="text-[11px] font-medium uppercase tracking-wide text-stone">Replies for this lead</p>
          {replies.length === 0 ? (
            <p className="mt-1 text-[12px] text-graphite">No replies yet.</p>
          ) : (
            <ul className="mt-2 space-y-1">
              {replies.map((message) => (
                <li key={message.id} className="text-[12px] text-graphite">
                  {message.subject} <span className="text-stone">· {message.deliveryStatus.toLowerCase()}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
