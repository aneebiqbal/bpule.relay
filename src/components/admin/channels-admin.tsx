'use client'

/**
 * Admin → Channels — configure the execution catalog that feeds Work Setup.
 *
 * Every change goes through /api/admin/channels*: built-in templates are
 * read-only; custom channels and their activity definitions are data, so a new
 * business category needs no application-code change.
 */
import { useCallback, useEffect, useState } from 'react'
import { ArrowUpRight, Plus, ShieldCheck, Sparkles } from 'lucide-react'
import { V4Empty, V4Error, V4Panel } from '@/components/v4/primitives'
import { Button } from '@/components/ui/button'
import {
  COUNTING_MODES,
  EVIDENCE_POLICIES,
  OPERATION_MODES,
  type ChannelTemplate,
} from '@/lib/execution/activity-catalog'
import { CHANNEL_CAPABILITIES, CHANNEL_CATEGORY_LABELS, channelCapability } from '@/lib/execution/channel-library'

interface ChannelRow {
  id: string
  organization_id: string | null
  slug: string
  name: string
  description: string | null
  template: ChannelTemplate
  operation_mode: string
  enabled: boolean
  revision: number
}

interface ActivityRow {
  id: string
  channel_id: string
  key: string
  label: string
  counting_mode: string
  evidence_policy: string
  targetable: boolean
  enabled: boolean
  effort_minutes: number
  version: number
  effective_until: string | null
}

const inputClass = 'h-8 w-full rounded-md border border-line bg-bone px-2 text-[12px] text-ink outline-none focus:border-orange/50'

export function ChannelsAdmin() {
  const [channels, setChannels] = useState<ChannelRow[]>([])
  const [activities, setActivities] = useState<ActivityRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [channelForm, setChannelForm] = useState({ name: '', slug: '', description: '', template: 'custom' as ChannelTemplate, operationMode: 'manual_evidence' })
  const [activityForm, setActivityForm] = useState<Record<string, { key: string; label: string; countingMode: string; evidencePolicy: string; targetable: boolean; effortMinutes: number }>>({})
  const [proposalNotice, setProposalNotice] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [editForm, setEditForm] = useState({ name: '', description: '', operationMode: 'manual_evidence' })

  const load = useCallback(async () => {
    setError(null)
    try {
      const response = await fetch('/api/admin/channels', { cache: 'no-store' })
      const body = (await response.json().catch(() => ({}))) as { channels?: ChannelRow[]; activities?: ActivityRow[]; error?: string }
      if (!response.ok) throw new Error(body.error ?? 'Failed to load channels.')
      setChannels(body.channels ?? [])
      setActivities(body.activities ?? [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load channels.')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function post(url: string, method: string, payload?: unknown): Promise<boolean> {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(url, {
        method,
        headers: payload === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      })
      const body = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) throw new Error(body.error ?? 'Save failed.')
      await load()
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed.')
      return false
    } finally {
      setBusy(false)
    }
  }

  function activitiesFor(channelId: string): ActivityRow[] {
    return activities.filter((row) => row.channel_id === channelId && row.effective_until === null)
  }

  const presentChannels = new Set(channels.flatMap((row) => [row.slug, row.template]))
  const libraryAvailable = CHANNEL_CAPABILITIES.filter(
    (capability) => !presentChannels.has(capability.slug) && !presentChannels.has(capability.template),
  )

  async function addFromLibrary(slug: string): Promise<void> {
    const capability = channelCapability(slug)
    if (!capability) return
    await post('/api/admin/channels', 'POST', {
      slug: capability.slug,
      name: capability.name,
      description: capability.description,
      template: capability.template,
      operationMode:
        capability.integration === 'manual'
          ? 'manual_evidence'
          : capability.integration === 'relay_native'
            ? 'relay_native'
            : capability.integration === 'import_webhook'
              ? 'import_webhook'
              : 'connected_provider',
      seedActivities: true,
    })
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-5 py-10 sm:px-8">
      {error && <div className="mt-4"><V4Error message={error} /></div>}

      <section aria-label="Channel library" className="mt-8">
        <div className="flex items-baseline justify-between gap-3">
          <div>
            <h2 className="text-sm font-medium text-ink">Available channel library</h2>
            <p className="mt-0.5 text-[11px] text-stone">
              Researched capabilities. Adding one creates a configurable channel with its default activities — no code change.
            </p>
          </div>
          <span className="text-[11px] text-stone">{libraryAvailable.length} available</span>
        </div>
        {libraryAvailable.length === 0 ? (
          <p className="mt-3 rounded-lg border border-line bg-bone-raised px-3 py-2.5 text-[12px] text-stone">
            Every researched channel is already configured for this organization.
          </p>
        ) : (
          <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {libraryAvailable.map((capability) => (
              <div key={capability.slug} className="flex flex-col rounded-lg border border-line bg-bone-raised p-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[12px] font-medium text-ink">{capability.name}</p>
                    <p className="text-[10px] uppercase tracking-wide text-stone">
                      {CHANNEL_CATEGORY_LABELS[capability.category]}
                    </p>
                  </div>
                  <Button type="button" size="xs" variant="secondary" disabled={busy} onClick={() => addFromLibrary(capability.slug)}>
                    <Plus className="size-3" aria-hidden /> Add
                  </Button>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-graphite">{capability.description}</p>
                <dl className="mt-2 space-y-1 text-[10px] text-stone">
                  <div className="flex gap-1.5">
                    <dt className="shrink-0 font-medium text-graphite">Eligibility</dt>
                    <dd className="min-w-0">{capability.eligibility}</dd>
                  </div>
                  <div className="flex gap-1.5">
                    <dt className="shrink-0 font-medium text-graphite">Accounts</dt>
                    <dd className="min-w-0">{capability.accountTypes.join(', ')}</dd>
                  </div>
                  <div className="flex gap-1.5">
                    <dt className="shrink-0 font-medium text-graphite">Integration</dt>
                    <dd className="min-w-0">{capability.integration.replace(/_/g, ' ')}</dd>
                  </div>
                  <div className="flex gap-1.5">
                    <dt className="shrink-0 font-medium text-graphite">Verified</dt>
                    <dd className="min-w-0">
                      <a href={capability.officialUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-ink underline decoration-line underline-offset-2 hover:decoration-ink">
                        {capability.verifiedAt} <ArrowUpRight className="size-2.5" aria-hidden />
                      </a>
                    </dd>
                  </div>
                </dl>
                <p className="mt-2 text-[10px] leading-relaxed text-stone">{capability.restrictions}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="mt-8 grid gap-4 lg:grid-cols-3">
        <V4Panel className="lg:col-span-1">
          <h2 className="text-sm font-medium text-ink">New custom channel</h2>
          <div className="mt-3 space-y-2">
            <input aria-label="Name (e.g. Partner Outreach)" className={inputClass} placeholder="Name (e.g. Partner Outreach)" value={channelForm.name} onChange={(event) => setChannelForm({ ...channelForm, name: event.target.value })} />
            <input aria-label="slug (e.g. partner-outreach)" className={inputClass} placeholder="slug (e.g. partner-outreach)" value={channelForm.slug} onChange={(event) => setChannelForm({ ...channelForm, slug: event.target.value.toLowerCase() })} />
            <textarea aria-label="Description" className="min-h-16 w-full rounded-md border border-line bg-bone px-2 py-1.5 text-[12px] text-ink outline-none focus:border-orange/50" placeholder="Description" value={channelForm.description} onChange={(event) => setChannelForm({ ...channelForm, description: event.target.value })} />
            <select aria-label="Operation mode" className={inputClass} value={channelForm.operationMode} onChange={(event) => setChannelForm({ ...channelForm, operationMode: event.target.value })}>
              {OPERATION_MODES.map((mode) => <option key={mode} value={mode}>{mode.replace(/_/g, ' ')}</option>)}
            </select>
            <Button
              type="button"
              variant="orange"
              disabled={busy || !channelForm.name.trim() || !channelForm.slug.trim()}
              aria-describedby="create-channel-precondition"
              onClick={async () => {
              const ok = await post('/api/admin/channels', 'POST', {
                name: channelForm.name.trim(),
                slug: channelForm.slug.trim(),
                description: channelForm.description.trim() || null,
                template: 'custom',
                operationMode: channelForm.operationMode,
              })
              if (ok) setChannelForm({ name: '', slug: '', description: '', template: 'custom', operationMode: 'manual_evidence' })
            }}>
              <Plus className="size-3.5" aria-hidden /> Create channel
            </Button>
            <p id="create-channel-precondition" className="text-[11px] text-stone">
              Name and slug are required.
            </p>
          </div>
        </V4Panel>

        <div className="space-y-4 lg:col-span-2">
          {channels.length === 0 && <V4Empty title="No channels yet" body="Built-in templates load after the catalog migration is applied." />}
          {channels.map((channel) => {
            const isSystem = channel.organization_id === null
            const rows = activitiesFor(channel.id)
            const draft = activityForm[channel.id] ?? { key: '', label: '', countingMode: 'unique_verified_event', evidencePolicy: 'internal_record', targetable: false, effortMinutes: 5 }
            return (
              <V4Panel key={channel.id}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-medium text-ink">{channel.name}</h3>
                      {isSystem
                        ? <span className="inline-flex items-center gap-1 rounded-full bg-bone-raised px-2 py-0.5 text-[10px] uppercase tracking-wide text-stone ring-1 ring-line"><ShieldCheck className="size-3" aria-hidden />template</span>
                        : <button type="button" onClick={() => post(`/api/admin/channels/${channel.id}`, 'PATCH', { enabled: !channel.enabled })} className="rounded-full bg-bone-raised px-2 py-0.5 text-[10px] uppercase tracking-wide text-stone ring-1 ring-line hover:text-ink">
                            {channel.enabled ? 'enabled' : 'disabled'}
                          </button>}
                    </div>
                    <p className="mt-1 text-[11px] text-stone">{channel.slug} · {channel.template} · {channel.operation_mode.replace(/_/g, ' ')}</p>
                    {channel.description && <p className="mt-1 text-[12px] text-graphite">{channel.description}</p>}
                  </div>
                  {!isSystem && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => {
                          setEditing(channel.id)
                          setEditForm({
                            name: channel.name,
                            description: channel.description ?? '',
                            operationMode: channel.operation_mode,
                          })
                        }}
                      >
                        Rename / edit
                      </Button>
                      <Button type="button" size="xs" variant="ghost" disabled={busy || !channel.enabled} onClick={() => post(`/api/admin/channels/${channel.id}`, 'DELETE')}>
                        Archive
                      </Button>
                    </div>
                  )}
                </div>

                {editing === channel.id && (
                  <div className="mt-3 space-y-2 rounded-lg border border-dashed border-line p-2.5">
                    <input aria-label={`Rename ${channel.name}`} className={inputClass} value={editForm.name} onChange={(event) => setEditForm({ ...editForm, name: event.target.value })} />
                    <textarea aria-label={`Description for ${channel.name}`} className="min-h-14 w-full rounded-md border border-line bg-bone px-2 py-1.5 text-[12px] text-ink outline-none focus:border-orange/50" value={editForm.description} onChange={(event) => setEditForm({ ...editForm, description: event.target.value })} />
                    <select aria-label={`Operation mode for ${channel.name}`} className={inputClass} value={editForm.operationMode} onChange={(event) => setEditForm({ ...editForm, operationMode: event.target.value })}>
                      {OPERATION_MODES.map((mode) => <option key={mode} value={mode}>{mode.replace(/_/g, ' ')}</option>)}
                    </select>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={busy || !editForm.name.trim()}
                        onClick={async () => {
                          const ok = await post(`/api/admin/channels/${channel.id}`, 'PATCH', {
                            name: editForm.name.trim(),
                            description: editForm.description.trim() || null,
                            operationMode: editForm.operationMode,
                          })
                          if (ok) setEditing(null)
                        }}
                      >
                        Save changes
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>
                        Cancel
                      </Button>
                    </div>
                    <p className="text-[10px] text-stone">The slug is stable and never changes; historical records keep their provenance.</p>
                  </div>
                )}

                <div className="mt-3 space-y-1.5">
                  {rows.length === 0 && <p className="text-[11px] text-stone">No activities defined yet.</p>}
                  {rows.map((row) => (
                    <div key={row.id} className="flex items-center justify-between gap-3 rounded-lg border border-line bg-bone-raised px-3 py-2">
                      <div>
                        <p className="text-[12px] text-ink">{row.label}</p>
                        <p className="text-[10px] text-stone">
                          {row.key} · {row.counting_mode.replace(/_/g, ' ')} · {row.evidence_policy.replace(/_/g, ' ')} · {row.effort_minutes}m
                          {row.targetable ? ' · targetable' : ' · tracked'} · v{row.version}
                        </p>
                      </div>
                      {!isSystem && (
                        <button type="button" onClick={() => post(`/api/admin/channels/activities/${row.id}`, 'PATCH', { enabled: !row.enabled })} className="rounded-full bg-bone px-2 py-0.5 text-[10px] uppercase tracking-wide text-stone ring-1 ring-line hover:text-ink">
                          {row.enabled ? 'enabled' : 'disabled'}
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                {!isSystem && (
                  <div className="mt-3 rounded-lg border border-dashed border-line p-2.5">
                    <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Add activity</p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <input aria-label={`Activity key for ${channel.name}`} className={inputClass} placeholder="key (e.g. intro_sent)" value={draft.key} onChange={(event) => setActivityForm({ ...activityForm, [channel.id]: { ...draft, key: event.target.value } })} />
                      <input aria-label={`Activity label for ${channel.name}`} className={inputClass} placeholder="Label" value={draft.label} onChange={(event) => setActivityForm({ ...activityForm, [channel.id]: { ...draft, label: event.target.value } })} />
                      <select aria-label={`Counting mode for ${channel.name}`} className={inputClass} value={draft.countingMode} onChange={(event) => setActivityForm({ ...activityForm, [channel.id]: { ...draft, countingMode: event.target.value } })}>
                        {COUNTING_MODES.map((mode) => <option key={mode} value={mode}>{mode.replace(/_/g, ' ')}</option>)}
                      </select>
                      <select aria-label={`Evidence policy for ${channel.name}`} className={inputClass} value={draft.evidencePolicy} onChange={(event) => setActivityForm({ ...activityForm, [channel.id]: { ...draft, evidencePolicy: event.target.value } })}>
                        {EVIDENCE_POLICIES.map((policy) => <option key={policy} value={policy}>{policy.replace(/_/g, ' ')}</option>)}
                      </select>
                      <label className="flex items-center gap-1.5 text-[11px] text-graphite">
                        <input type="checkbox" checked={draft.targetable} onChange={(event) => setActivityForm({ ...activityForm, [channel.id]: { ...draft, targetable: event.target.checked } })} />
                        Targetable
                      </label>
                      <input aria-label={`Effort minutes for ${channel.name}`} className={inputClass} type="number" min={0} max={480} value={draft.effortMinutes} onChange={(event) => setActivityForm({ ...activityForm, [channel.id]: { ...draft, effortMinutes: Number(event.target.value) || 0 } })} />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button type="button" size="sm" variant="secondary" disabled={busy || !draft.key.trim() || !draft.label.trim()} onClick={async () => {
                        const ok = await post(`/api/admin/channels/${channel.id}/activities`, 'POST', {
                          key: draft.key.trim(),
                          label: draft.label.trim(),
                          countingMode: draft.countingMode,
                          evidencePolicy: draft.evidencePolicy,
                          targetable: draft.targetable,
                          effortMinutes: draft.effortMinutes,
                        })
                        if (ok) setActivityForm({ ...activityForm, [channel.id]: { key: '', label: '', countingMode: 'unique_verified_event', evidencePolicy: 'internal_record', targetable: false, effortMinutes: 5 } })
                      }}>
                        Add activity
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={async () => {
                          const description = window.prompt('Describe the work done on this channel:', channel.description || channel.name)
                          if (!description) return
                          setBusy(true)
                          try {
                            const response = await fetch('/api/admin/channels/ai-proposal', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ description }),
                            })
                            const data = await response.json().catch(() => ({}))
                            if (!response.ok) throw new Error(data.error || 'Proposal failed')
                            const activities = (data.proposal?.activities ?? []) as Array<Record<string, unknown>>
                            let added = 0
                            for (const activity of activities) {
                              const ok = await post(`/api/admin/channels/${channel.id}/activities`, 'POST', {
                                key: activity.key,
                                label: activity.label,
                                countingMode: activity.counting_mode,
                                evidencePolicy: activity.evidence_policy,
                                targetable: activity.targetable,
                                effortMinutes: activity.effort_minutes,
                              })
                              if (ok) added += 1
                            }
                            setProposalNotice(
                              data.source === 'ai'
                                ? `AI proposed ${activities.length} activities; ${added} added. Review each one.`
                                : `${data.reason ?? 'AI unavailable.'} ${added} fallback activit${added === 1 ? 'y' : 'ies'} added; review before use.`,
                            )
                          } catch (error) {
                            setProposalNotice(error instanceof Error ? error.message : 'Proposal failed')
                          } finally {
                            setBusy(false)
                          }
                        }}
                      >
                        <Sparkles /> AI propose activities
                      </Button>
                    </div>
                    {proposalNotice && <p className="mt-2 text-[11px] text-stone">{proposalNotice}</p>}
                  </div>
                )}
              </V4Panel>
            )
          })}
        </div>
      </div>
    </div>
  )
}
