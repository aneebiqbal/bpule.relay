'use client'

/**
 * Add profile — the ONE compact create form.
 *
 * Default path: name, professional role, company, profile URL, primary operator
 * and backup operator. One submit. The profile exists as soon as the form is
 * saved — AI persona onboarding (CV upload) and channel detail are progressive
 * disclosure behind "Advanced", never a prerequisite for a basic assignment.
 *
 * The write is the canonical `/api/team/profile-onboarding` endpoint; this
 * component holds no second write path.
 */
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { cn } from 'cn'
import { V4Panel } from '@/components/v4/primitives'
import { UploadBatchUploader } from '@/components/profile-intelligence/upload-batch'
import { activityLabel, defaultTargetsForChannel } from '@/lib/accountability/default-targets'
import { ChannelBadge } from '@/components/ui/channel-badge'
import { channelLabel, normalizeChannel } from '@/lib/profiles/channel'
import { pollBatch } from '@/lib/profile-intelligence/batch-poller'

type ChannelId = 'linkedin' | 'upwork' | 'direct_apply' | 'easy_apply'

interface RepOption {
  id: string
  name: string
  profiles: string[]
}

interface ChannelState {
  channel: ChannelId
  enabled: boolean
  identityName: string
  title: string
}

interface OnboardingResult {
  status: 'ready' | 'partial' | 'failed'
  profileId: string | null
  identities: Array<{ id: string; channel: string; identityName: string }>
  assignments: Array<{ repId: string; identityId: string }>
  failed: 'profile' | 'identities' | 'assign' | null
  errors: string[]
}

const DEFAULT_CHANNELS: ChannelState[] = [
  { channel: 'linkedin', enabled: true, identityName: '', title: '' },
  { channel: 'direct_apply', enabled: false, identityName: '', title: '' },
  { channel: 'easy_apply', enabled: false, identityName: '', title: '' },
  { channel: 'upwork', enabled: false, identityName: '', title: '' },
]

/**
 * Channel-aware target templates. The canonical pack in
 * `lib/accountability/default-targets` is the single authority — this only
 * shapes it for the form, so a new profile can never seed a stale pack.
 */
function channelTargets(channel: string | null | undefined): Array<{ activityType: string; label: string; default: number }> {
  return defaultTargetsForChannel(normalizeChannel(channel)).map((row) => ({
    activityType: row.activityType,
    label: activityLabel(row.activityType),
    default: row.targetCount,
  }))
}

export function AddProfileWizard({
  reps,
  existingPeople = [],
  onClose,
}: {
  reps: RepOption[]
  /** Canonical people already in the directory — used only to warn on duplicates. */
  existingPeople?: Array<{ key: string; name: string }>
  onClose: () => void
}) {
  const router = useRouter()
  const [fullName, setFullName] = useState('')
  const [title, setTitle] = useState('')
  const [company, setCompany] = useState('')
  const [profileUrl, setProfileUrl] = useState('')
  const [primaryRepId, setPrimaryRepId] = useState('')
  const [backupRepId, setBackupRepId] = useState('')
  const [advanced, setAdvanced] = useState(false)
  const [source, setSource] = useState<'paste' | 'upload'>('paste')
  const [summary, setSummary] = useState('')
  const [skills, setSkills] = useState('')
  const [headline, setHeadline] = useState('')
  const [channels, setChannels] = useState<ChannelState[]>(DEFAULT_CHANNELS)
  const [profileId, setProfileId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const selectedChannels = channels.filter((channel) => channel.enabled)
  const selectedPrimary = reps.find((rep) => rep.id === primaryRepId)
  const duplicate = fullName.trim()
    ? existingPeople.find((person) => person.name.trim().toLowerCase() === fullName.trim().toLowerCase())
    : undefined

  async function processUpload(batchId: string) {
    setProcessing(true)
    setError(null)
    const end = await pollBatch({
      step: async () => {
        const res = await fetch(`/api/profile-intelligence/batch/${batchId}/process`, { method: 'POST' })
        const body = await res.json().catch(() => null)
        return { ok: res.ok, status: res.status, body }
      },
    })
    if (end.kind !== 'done') {
      setError(end.kind === 'cancelled' ? 'Processing cancelled.' : end.message)
      setProcessing(false)
      return
    }
    try {
      const res = await fetch(`/api/profile-intelligence/batch/${batchId}`)
      const data = await res.json()
      const source = (data.sources ?? []).find((item: { profile_id?: string }) => item.profile_id)
      if (!source?.profile_id) {
        // The processor records the real reason on each source; never hide it
        // behind a generic message when a document fails.
        const failed = (data.sources ?? []).find((item: { error_message?: string | null }) => item.error_message)
        const detail = failed?.error_message ?? data?.batch?.error_message ?? 'The document was processed, but no profile was created.'
        setError(detail)
        setProcessing(false)
        return
      }
      const profileRes = await fetch(`/api/profile-intelligence/profiles/${source.profile_id}`)
      const profile = await profileRes.json()
      const profileData = profile?.profile ?? profile ?? {}
      setProfileId(source.profile_id)
      setFullName(profileData.fullName ?? profileData.full_name ?? profileData.displayName ?? '')
      setTitle(profileData.currentRole ?? profileData.current_role ?? profileData.title ?? '')
      setSummary(profileData.professionalSummary ?? profileData.professional_summary ?? '')
      setSkills((profileData.primarySkills ?? profileData.primary_skills ?? []).join(', '))
      setProfileUrl(profileData.profileUrl ?? profileData.profile_url ?? '')
      setSource('paste')
    } catch {
      setError('Could not read the created profile.')
    }
    setProcessing(false)
  }

  async function handleSave() {
    if (!fullName.trim()) {
      setError('Name is required.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/team/profile-onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: profileId ?? undefined,
          profile: {
            fullName: fullName.trim(),
            title: title.trim() || undefined,
            company: company.trim() || undefined,
            summary: summary.trim() || undefined,
            skills: skills.split(',').map((skill) => skill.trim()).filter(Boolean),
            profileUrl: profileUrl.trim() || undefined,
            headline: headline.trim() || undefined,
          },
          channels: selectedChannels.map((channel) => ({
            channel: channel.channel,
            identityName: channel.identityName.trim() || fullName.trim(),
            title: channel.title.trim() || undefined,
          })),
          // Both operators are optional: a profile may exist before it is assigned.
          repId: primaryRepId || undefined,
          backupRepId: backupRepId || undefined,
        }),
      })
      const data: OnboardingResult | null = await res.json().catch(() => null)
      if (!res.ok && !data?.status) {
        setError((data as { error?: string } | null)?.error ?? 'Could not save the profile.')
        return
      }
      if (data?.status === 'failed') {
        setError(data.errors[0] ?? 'Could not create the profile.')
        return
      }
      // The list is server-rendered; refresh and close so the new row is
      // visible immediately, with no second navigation.
      router.refresh()
      onClose()
    } catch {
      setError('Could not save the profile. Check your connection and try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/40 p-4 backdrop-blur-sm">
      <V4Panel className="my-8 w-full max-w-2xl" innerClassName="p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-mono-medium text-[10px] uppercase tracking-[0.18em] text-stone">Add profile</p>
            <h2 className="mt-1 text-[20px] font-medium tracking-[-0.01em] text-ink">Create a sending profile</h2>
            <p className="mt-1 text-[12px] text-graphite">
              One form. The profile is visible in Team → Profiles the moment it is saved.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-line px-2.5 py-1 text-[12px] font-medium text-graphite transition-colors hover:bg-bone hover:text-ink"
          >
            Close
          </button>
        </div>

        {error && (
          <div role="alert" className="mt-4 rounded-xl border border-status-danger/30 bg-status-danger/5 px-4 py-3 text-[12px] text-graphite">
            {error}
          </div>
        )}

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <Field label="Name" value={fullName} onChange={setFullName} placeholder="Jane Doe" required />
          <Field label="Professional role" value={title} onChange={setTitle} placeholder="Senior Engineer" />
          <Field label="Company" value={company} onChange={setCompany} placeholder="Optional" />
          <Field label="Profile URL" value={profileUrl} onChange={setProfileUrl} placeholder="https://linkedin.com/in/…" />
          <div>
            <label htmlFor="profile-primary" className="text-[12px] font-medium text-graphite">Primary operator</label>
            <select
              id="profile-primary"
              value={primaryRepId}
              onChange={(event) => setPrimaryRepId(event.target.value)}
              className="mt-1.5 h-10 w-full rounded-lg border border-line bg-bone-raised px-3 text-[13px] text-ink"
            >
              <option value="">Unassigned — assign later</option>
              {reps.map((rep) => (
                <option key={rep.id} value={rep.id}>{rep.name}</option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-stone">Owns this profile&apos;s channels. Leave empty to assign from Team.</p>
          </div>
          <div>
            <label htmlFor="profile-backup" className="text-[12px] font-medium text-graphite">Backup operator</label>
            <select
              id="profile-backup"
              value={backupRepId}
              onChange={(event) => setBackupRepId(event.target.value)}
              disabled={!primaryRepId}
              className="mt-1.5 h-10 w-full rounded-lg border border-line bg-bone-raised px-3 text-[13px] text-ink disabled:opacity-50"
            >
              <option value="">No backup</option>
              {reps.filter((rep) => rep.id !== primaryRepId).map((rep) => (
                <option key={rep.id} value={rep.id}>{rep.name}</option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-stone">Eligibility only. Never executes unless coverage activates them.</p>
          </div>
        </div>

        {duplicate && (
          <div role="alert" className="mt-4 rounded-xl border border-status-warning/30 bg-status-warning/5 px-4 py-3">
            <p className="text-[13px] font-medium text-ink">{duplicate.name} already exists</p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <Link
                href={`/team/profiles/${duplicate.key}`}
                className="rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-bone"
              >
                Open existing profile
              </Link>
              <span className="text-[12px] text-graphite">
                Continue only to create a separate person. Relay never merges silently.
              </span>
            </div>
          </div>
        )}

        <div className="mt-4">
          <button
            type="button"
            onClick={() => setAdvanced((current) => !current)}
            aria-expanded={advanced}
            className="text-[12px] font-medium text-graphite underline-offset-2 transition-colors hover:text-ink hover:underline"
          >
            {advanced ? 'Hide advanced' : 'Advanced: CV, summary, channels, targets'}
          </button>
        </div>

        {advanced && (
          <div className="mt-4 space-y-4 border-t border-line/70 pt-4">
            <div className="flex gap-1.5">
              {(['paste', 'upload'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setSource(tab)}
                  className={cn(
                    'rounded-full px-3 py-1.5 text-[12px] font-medium ring-1 transition-colors',
                    source === tab ? 'bg-solid text-on-solid ring-solid' : 'bg-bone text-graphite ring-line hover:text-ink',
                  )}
                >
                  {tab === 'paste' ? 'Paste information' : 'Upload a CV'}
                </button>
              ))}
            </div>

            {source === 'upload' ? (
              <div className="space-y-3">
                <UploadBatchUploader
                  orgId={''}
                  isAdmin
                  onBatchCreated={(batch) => {
                    void processUpload(batch.id)
                  }}
                />
                <p className="text-[11px] text-stone">
                  {processing ? 'Processing the document…' : 'The document is optional. It fills the fields above; it is never required to save.'}
                </p>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Summary" value={summary} onChange={setSummary} placeholder="Short professional summary" multiline />
                <Field label="Skills" value={skills} onChange={setSkills} placeholder="React, Node, Postgres" hint="Separate with commas." />
                <Field label="Headline" value={headline} onChange={setHeadline} placeholder="Optional headline" />
              </div>
            )}

            <div>
              <p className="text-[12px] font-medium text-graphite">Channels</p>
              <p className="mt-0.5 text-[11px] text-stone">
                One person, many authorized channels. Each channel keeps its own identity, operators and targets.
              </p>
              <div className="mt-2 space-y-2">
                {channels.map((channel) => (
                  <div key={channel.channel} className="rounded-xl ring-1 ring-line">
                    <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5">
                      <input
                        type="checkbox"
                        checked={channel.enabled}
                        onChange={(event) =>
                          setChannels((prev) =>
                            prev.map((item) => (item.channel === channel.channel ? { ...item, enabled: event.target.checked } : item)),
                          )
                        }
                        className="size-4 accent-orange"
                      />
                      <ChannelBadge channel={channel.channel} />
                      <span className="text-[12px] text-graphite">{channelLabel(channel.channel)}</span>
                    </label>
                    {channel.enabled && (
                      <div className="grid gap-3 border-t border-line/70 px-4 py-3 sm:grid-cols-2">
                        <Field
                          label={`${channelLabel(channel.channel)} identity name`}
                          value={channel.identityName}
                          onChange={(value) => setChannels((prev) => prev.map((item) => (item.channel === channel.channel ? { ...item, identityName: value } : item)))}
                        />
                        <Field
                          label="Title"
                          value={channel.title}
                          onChange={(value) => setChannels((prev) => prev.map((item) => (item.channel === channel.channel ? { ...item, title: value } : item)))}
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl bg-bone px-4 py-3 ring-1 ring-line">
              <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-stone">Daily targets</p>
              <p className="mt-1 text-[12px] text-graphite">
                Seeded from the canonical channel pack when the profile is saved. Edit them any time from the profile&apos;s Channels tab.
              </p>
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {selectedChannels.flatMap((channel) =>
                  channelTargets(channel.channel).map((item) => (
                    <li key={`${channel.channel}-${item.activityType}`} className="rounded-full bg-bone-raised px-2 py-0.5 text-[11px] text-graphite ring-1 ring-line">
                      {channelLabel(channel.channel)} · {item.label} {item.default}
                    </li>
                  )),
                )}
              </ul>
            </div>

            {selectedPrimary && (
              <div className="rounded-xl bg-bone px-4 py-3 ring-1 ring-line">
                <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-stone">{selectedPrimary.name} currently has</p>
                {selectedPrimary.profiles.length > 0 ? (
                  <ul className="mt-2 space-y-1">
                    {selectedPrimary.profiles.map((profile) => (
                      <li key={profile} className="text-[12px] text-ink">{profile}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-[12px] text-stone">No profiles assigned yet.</p>
                )}
              </div>
            )}
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] text-stone">
            {selectedChannels.length === 0
              ? 'No channels selected — the profile is saved and can be assigned after a channel is added.'
              : `${selectedChannels.length} channel${selectedChannels.length === 1 ? '' : 's'} selected`}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-line px-4 py-2 text-[13px] font-medium text-graphite hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || processing || !fullName.trim()}
              className="rounded-lg bg-solid px-4 py-2 text-[13px] font-medium text-on-solid transition-transform active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Create profile'}
            </button>
          </div>
        </div>
      </V4Panel>
    </div>
  )
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  hint,
  multiline = false,
  required = false,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  hint?: string
  multiline?: boolean
  required?: boolean
}) {
  const id = `profile-${label.toLowerCase().replace(/[^a-z]+/g, '-')}`
  return (
    <div>
      <label htmlFor={id} className="text-[12px] font-medium text-graphite">
        {label}
        {required && <span className="ml-0.5 text-status-danger" aria-hidden="true">*</span>}
      </label>
      {multiline ? (
        <textarea
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          rows={3}
          className="mt-1.5 w-full rounded-lg border border-line bg-bone-raised px-3 py-2 text-[13px] text-ink"
        />
      ) : (
        <input
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          className="mt-1.5 h-10 w-full rounded-lg border border-line bg-bone-raised px-3 text-[13px] text-ink"
        />
      )}
      {hint && <p className="mt-1 text-[11px] text-stone">{hint}</p>}
    </div>
  )
}
