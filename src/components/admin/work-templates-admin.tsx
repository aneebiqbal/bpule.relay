'use client'

/**
 * Admin → Work Templates — organization-scoped reusable work shapes.
 *
 * A template is a configuration document. Applying it calls the canonical Work
 * Setup writer, so the requirements it creates are indistinguishable from a
 * hand-built assignment and a repeated apply changes nothing.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Archive, ArchiveRestore, Copy, Pencil, Plus, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { V4Empty, V4Error, V4Panel } from '@/components/v4/primitives'

interface Lane {
  activityKey: string
  targetCount: number
  recurrence: 'NONE' | 'DAILY' | 'WEEKDAYS'
  evidencePolicy?: string | null
  reviewPolicy?: 'none' | 'manager_review'
}

interface TemplateRow {
  id: string
  name: string
  description: string | null
  channel_id: string | null
  lanes: Lane[]
  archived_at: string | null
  updated_at: string
}

interface IdentityRow {
  identityId: string
  identityName: string
  channelId: string | null
  profileName: string | null
  status: string
}

interface RepRow {
  id: string
  name: string
}

interface CatalogChannel {
  id: string
  slug: string
  name: string
}

interface CatalogActivity {
  channelId: string
  key: string
  label: string
  evidencePolicy: string
  targetable: boolean
}

interface SetupPayload {
  reps: RepRow[]
  rows: IdentityRow[]
  catalog: { channels: CatalogChannel[]; definitions: CatalogActivity[] }
}

const inputClass =
  'h-9 w-full rounded-lg border border-line bg-bone px-3 text-[13px] text-ink outline-none transition-colors focus:border-orange/50'
const labelClass = 'text-[11px] font-medium uppercase tracking-[0.12em] text-stone'

export function WorkTemplatesAdmin() {
  const [templates, setTemplates] = useState<TemplateRow[]>([])
  const [setup, setSetup] = useState<SetupPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<TemplateRow | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [applyTarget, setApplyTarget] = useState<TemplateRow | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const [templateRes, setupRes] = await Promise.all([
        fetch('/api/admin/work-templates', { cache: 'no-store' }),
        fetch('/api/admin/work-setup', { cache: 'no-store' }),
      ])
      const templateData = await templateRes.json()
      if (!templateRes.ok) throw new Error(templateData.error || 'Failed to load templates')
      const setupData = await setupRes.json()
      if (!setupRes.ok) throw new Error(setupData.error || 'Failed to load work setup')
      setTemplates(templateData.templates ?? [])
      setSetup(setupData)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const activitiesByChannel = useMemo(() => {
    const map = new Map<string, CatalogActivity[]>()
    for (const channel of setup?.catalog.channels ?? []) {
      map.set(
        channel.id,
        // The catalog payload is camelCase (`channelId`), not the DB column name.
        (setup?.catalog.definitions ?? []).filter((definition) => definition.channelId === channel.id),
      )
    }
    return map
  }, [setup])

  async function call(url: string, method: string, body?: unknown) {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Request failed')
      return data
    } finally {
      setBusy(false)
    }
  }

  async function mutate(action: () => Promise<unknown>) {
    try {
      await action()
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed')
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Admin · Work Setup</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">Work templates</h1>
          <p className="mt-1 max-w-2xl text-[13px] text-graphite">
            Save a channel’s lanes, quantities and review rules once, then apply them to several accounts. Applying the
            same template twice never duplicates a requirement.
          </p>
        </div>
        <Button variant="orange" size="sm" disabled={busy} onClick={() => { setEditing(null); setEditorOpen(true) }}>
          <Plus /> New template
        </Button>
      </div>

      {error && <div className="mt-4"><V4Error message={error} onRetry={() => void load()} /></div>}

      <div className="mt-6 space-y-3">
        {templates.length === 0 && !error && (
          <V4Empty title="No work templates yet" body="Create a template to reuse a channel's requirements across accounts." />
        )}
        {templates.map((template) => (
          <V4Panel key={template.id} className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="truncate text-[14px] font-medium text-ink">{template.name}</p>
                  {template.archived_at && (
                    <span className="rounded-full bg-bone-raised px-2 py-0.5 text-[10px] uppercase tracking-wide text-stone ring-1 ring-line">Archived</span>
                  )}
                </div>
                {template.description && <p className="mt-1 text-[12px] text-graphite">{template.description}</p>}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {template.lanes.map((lane) => (
                    <span key={lane.activityKey} className="rounded-full bg-bone-raised px-2 py-0.5 text-[11px] text-graphite ring-1 ring-line">
                      {lane.activityKey.replaceAll('_', ' ')} · {lane.targetCount}
                      {lane.reviewPolicy === 'manager_review' ? ' · review' : ''}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <Button size="xs" variant="outline" disabled={busy || Boolean(template.archived_at)} onClick={() => setApplyTarget(template)}>
                  <Sparkles /> Apply
                </Button>
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => { setEditing(template); setEditorOpen(true) }}>
                  <Pencil /> Edit
                </Button>
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => mutate(() => call(`/api/admin/work-templates/${template.id}/duplicate`, 'POST'))}>
                  <Copy /> Duplicate
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => mutate(() => call(`/api/admin/work-templates/${template.id}?restore=${template.archived_at ? '1' : '0'}`, 'DELETE'))}
                >
                  {template.archived_at ? <ArchiveRestore /> : <Archive />}
                  {template.archived_at ? 'Restore' : 'Archive'}
                </Button>
              </div>
            </div>
          </V4Panel>
        ))}
      </div>

      {editorOpen && (
        <TemplateEditor
          template={editing}
          channels={setup?.catalog.channels ?? []}
          activitiesByChannel={activitiesByChannel}
          setupActivityFallback={setup?.catalog.definitions ?? []}
          busy={busy}
          onClose={() => setEditorOpen(false)}
          onSave={async (payload) => {
            await mutate(async () => {
              if (editing) return call(`/api/admin/work-templates/${editing.id}`, 'PATCH', payload)
              return call('/api/admin/work-templates', 'POST', payload)
            })
            setEditorOpen(false)
          }}
        />
      )}

      {applyTarget && setup && (
        <ApplyDialog
          template={applyTarget}
          setup={setup}
          busy={busy}
          onClose={() => setApplyTarget(null)}
          onApply={async (payload) => {
            await mutate(() => call(`/api/admin/work-templates/${applyTarget.id}/apply`, 'POST', payload))
            setApplyTarget(null)
          }}
        />
      )}
    </div>
  )
}

function TemplateEditor({
  template,
  channels,
  activitiesByChannel,
  setupActivityFallback,
  busy,
  onClose,
  onSave,
}: {
  template: TemplateRow | null
  channels: CatalogChannel[]
  activitiesByChannel: Map<string, CatalogActivity[]>
  setupActivityFallback: CatalogActivity[]
  busy: boolean
  onClose: () => void
  onSave: (payload: { name: string; description?: string; channelId?: string; lanes: Lane[] }) => Promise<void>
}) {
  const [name, setName] = useState(template?.name ?? '')
  const [description, setDescription] = useState(template?.description ?? '')
  const [channelId, setChannelId] = useState(template?.channel_id ?? '')
  const [lanes, setLanes] = useState<Lane[]>(template?.lanes ?? [])
  const [error, setError] = useState<string | null>(null)

  const activities = channelId ? (activitiesByChannel.get(channelId) ?? []) : (setupActivityFallback ?? [])

  function updateLane(index: number, patch: Partial<Lane>) {
    setLanes((current) => current.map((lane, i) => (i === index ? { ...lane, ...patch } : lane)))
  }

  async function save() {
    setError(null)
    if (!name.trim()) return setError('A template needs a name.')
    if (lanes.length === 0) return setError('Add at least one lane.')
    if (lanes.some((lane) => lane.targetCount < 0)) return setError('Quantities must be zero or positive.')
    try {
      await onSave({
        name: name.trim(),
        description: description.trim() || undefined,
        channelId: channelId || undefined,
        lanes,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed')
    }
  }

  return (
    <Dialog open onClose={onClose} title={template ? 'Edit template' : 'New work template'} description="The shape only — requirements are created when you apply it.">
      <div className="space-y-4">
        <div>
          <label className={labelClass}>Name</label>
          <input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} placeholder="Weekly outbound" />
        </div>
        <div>
          <label className={labelClass}>Description</label>
          <input className={inputClass} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Optional" />
        </div>
        <div>
          <label className={labelClass}>Channel</label>
          <select aria-label="Channel" className={inputClass} value={channelId} onChange={(event) => setChannelId(event.target.value)}>
            <option value="">No default channel</option>
            {channels.map((channel) => (
              <option key={channel.id} value={channel.id}>{channel.name}</option>
            ))}
          </select>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label className={labelClass}>Lanes</label>
            <Button
              size="xs"
              variant="outline"
              onClick={() => setLanes((current) => [...current, { activityKey: '', targetCount: 1, recurrence: 'NONE', reviewPolicy: 'none' }])}
            >
              <Plus /> Add lane
            </Button>
          </div>
          <div className="mt-2 space-y-2">
            {lanes.length === 0 && <p className="text-[12px] text-stone">No lanes yet.</p>}
            {lanes.map((lane, index) => (
              <div key={index} className="rounded-lg border border-line bg-bone p-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={`Activity for lane ${index + 1}`}
                    className={inputClass}
                    value={lane.activityKey}
                    onChange={(event) => {
                      const key = event.target.value
                      const definition = activities.find((item) => item.key === key)
                      updateLane(index, { activityKey: key, evidencePolicy: definition?.evidencePolicy ?? lane.evidencePolicy })
                    }}
                  >
                    <option value="">Choose an activity</option>
                    {activities.map((activity) => (
                      <option key={activity.key} value={activity.key}>{activity.label}</option>
                    ))}
                  </select>
                  <input
                    className={`${inputClass} w-24`}
                    type="number"
                    min={0}
                    value={lane.targetCount}
                    onChange={(event) => updateLane(index, { targetCount: Number(event.target.value) })}
                  />
                  <select
                    aria-label={`Recurrence for lane ${index + 1}`}
                    className={`${inputClass} w-32`}
                    value={lane.recurrence}
                    onChange={(event) => updateLane(index, { recurrence: event.target.value as Lane['recurrence'] })}
                  >
                    <option value="NONE">One-off</option>
                    <option value="DAILY">Daily</option>
                    <option value="WEEKDAYS">Weekdays</option>
                  </select>
                  <select
                    aria-label={`Review policy for lane ${index + 1}`}
                    className={`${inputClass} w-32`}
                    value={lane.reviewPolicy ?? 'none'}
                    onChange={(event) => updateLane(index, { reviewPolicy: event.target.value as Lane['reviewPolicy'] })}
                  >
                    <option value="none">No review</option>
                    <option value="manager_review">Manager review</option>
                  </select>
                  <Button size="xs" variant="ghost" onClick={() => setLanes((current) => current.filter((_, i) => i !== index))}>Remove</Button>
                </div>
                {lane.evidencePolicy && (
                  <p className="mt-1.5 text-[11px] text-stone">Evidence: {lane.evidencePolicy.replaceAll('_', ' ')}</p>
                )}
              </div>
            ))}
          </div>
        </div>

        {error && <p className="text-[12px] text-status-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button variant="orange" size="sm" disabled={busy} onClick={() => void save()}>Save template</Button>
        </div>
      </div>
    </Dialog>
  )
}

function ApplyDialog({
  template,
  setup,
  busy,
  onClose,
  onApply,
}: {
  template: TemplateRow
  setup: SetupPayload
  busy: boolean
  onClose: () => void
  onApply: (payload: { targets: Array<{ identityId: string; primaryRepId: string; operatorRepIds?: string[] }>; lanes?: Lane[] }) => Promise<void>
}) {
  const [selected, setSelected] = useState<Record<string, { primaryRepId: string; operatorRepIds: string[] }>>({})
  const [lanes, setLanes] = useState<Lane[]>(template.lanes)
  const [error, setError] = useState<string | null>(null)

  const identities = setup.rows.filter((row) => row.status !== 'archived')

  function toggle(identityId: string) {
    setSelected((current) => {
      const next = { ...current }
      if (next[identityId]) delete next[identityId]
      else next[identityId] = { primaryRepId: setup.reps[0]?.id ?? '', operatorRepIds: [] }
      return next
    })
  }

  async function apply() {
    setError(null)
    const targets = Object.entries(selected).map(([identityId, value]) => ({
      identityId,
      primaryRepId: value.primaryRepId,
      operatorRepIds: value.operatorRepIds,
    }))
    if (targets.length === 0) return setError('Choose at least one account.')
    if (targets.some((target) => !target.primaryRepId)) return setError('Choose a primary rep for every account.')
    try {
      await onApply({ targets, lanes })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Apply failed')
    }
  }

  return (
    <Dialog open onClose={onClose} title={`Apply “${template.name}”`} description="Each account gets one canonical Work Setup save. Re-running this changes nothing.">
      <div className="space-y-4">
        <div>
          <label className={labelClass}>Accounts</label>
          <div className="mt-2 max-h-56 space-y-1.5 overflow-y-auto rounded-lg border border-line bg-bone p-2">
            {identities.length === 0 && <p className="text-[12px] text-stone">No active accounts.</p>}
            {identities.map((identity) => (
              <label key={identity.identityId} className="flex cursor-pointer items-start gap-2 rounded-md p-1.5 hover:bg-bone-raised">
                <input type="checkbox" className="mt-0.5" checked={Boolean(selected[identity.identityId])} onChange={() => toggle(identity.identityId)} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] text-ink">{identity.identityName}</span>
                  {selected[identity.identityId] && (
                    <span className="mt-1.5 flex flex-wrap gap-1.5">
                      <select
                        aria-label={`Primary rep for ${identity.identityName}`}
                        className={`${inputClass} h-7 w-auto`}
                        value={selected[identity.identityId].primaryRepId}
                        onChange={(event) =>
                          setSelected((current) => ({
                            ...current,
                            [identity.identityId]: { ...current[identity.identityId], primaryRepId: event.target.value },
                          }))
                        }
                      >
                        {setup.reps.map((rep) => <option key={rep.id} value={rep.id}>{rep.name}</option>)}
                      </select>
                      <select
                        aria-label={`Operators for ${identity.identityName}`}
                        className={`${inputClass} h-7 w-auto`}
                        multiple
                        size={1}
                        value={selected[identity.identityId].operatorRepIds}
                        onChange={(event) =>
                          setSelected((current) => ({
                            ...current,
                            [identity.identityId]: {
                              ...current[identity.identityId],
                              operatorRepIds: Array.from(event.target.selectedOptions, (option) => option.value),
                            },
                          }))
                        }
                      >
                        {setup.reps.map((rep) => <option key={rep.id} value={rep.id}>{rep.name}</option>)}
                      </select>
                    </span>
                  )}
                </span>
              </label>
            ))}
          </div>
        </div>

        <div>
          <label className={labelClass}>Customize quantities</label>
          <div className="mt-2 space-y-1.5">
            {lanes.map((lane, index) => (
              <div key={lane.activityKey} className="flex items-center justify-between gap-3 rounded-lg border border-line bg-bone px-2.5 py-1.5">
                <span className="text-[12px] text-ink">{lane.activityKey.replaceAll('_', ' ')}</span>
                <input
                  className={`${inputClass} h-7 w-20`}
                  type="number"
                  min={0}
                  value={lane.targetCount}
                  onChange={(event) => setLanes((current) => current.map((item, i) => (i === index ? { ...item, targetCount: Number(event.target.value) } : item)))}
                />
              </div>
            ))}
          </div>
        </div>

        {error && <p className="text-[12px] text-status-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button variant="orange" size="sm" disabled={busy} onClick={() => void apply()}>Apply to {Object.keys(selected).length || '—'} account{Object.keys(selected).length === 1 ? '' : 's'}</Button>
        </div>
      </div>
    </Dialog>
  )
}
