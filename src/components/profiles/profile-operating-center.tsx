'use client'

/**
 * Profile operating center — ONE workspace per person.
 *
 * It composes the canonical profile operating model with the existing
 * canonical writers (ChannelTargetEditor, ManagePeopleDialog, CoverageActions,
 * ScheduleTab, KnowledgeWorkspace, HistoryTimeline) so a manager never has to
 * visit People, Channels, Work Setup and Admin separately. It introduces no
 * second profile, target or assignment writer.
 */
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowUpRight, MessageSquareText, Plus, Sparkles } from 'lucide-react'
import { cn } from 'cn'
import { Dialog, DialogActions } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { V4Reveal } from '@/components/v4/primitives'
import {
  OpsAvatar,
  OpsBarRow,
  OpsChip,
  OpsEmpty,
  OpsPageHeader,
  OpsPanel,
  OpsPanelHeader,
  OpsRing,
  OpsStatStrip,
  type OpsTone,
} from '@/components/ops/kit'
import { ChannelBadge } from '@/components/ui/channel-badge'
import { ResponsibilityStatus } from '@/components/ui/responsibility-status'
import { ChannelTargetEditor } from '@/components/team/channel-target-editor'
import { ManagePeopleDialog } from '@/components/coverage/manage-people-dialog'
import { CoverageActions, type CoveragePending } from '@/components/coverage/coverage-actions'
import { ScheduleTab, type OperatorStatus } from '@/components/team/schedule-tab'
import { KnowledgeWorkspace } from '@/components/team/knowledge-workspace'
import { EnrichPanel } from '@/components/profile-intelligence/enrich-panel'
import { HistoryTimeline } from '@/components/team/history-timeline'
import { AssignTaskButton } from '@/components/operations/assign-task-button'
import { RequestUpdateButton } from '@/components/operations/request-update-button'
import { ProfileTransferDialog } from '@/components/profiles/profile-transfer-dialog'
import { QuickAssignDrawer } from '@/components/team/quick-assign-drawer'
import { activityLabel } from '@/lib/accountability/default-targets'
import type { ActivityType } from '@/lib/domain/types'
import type { ProfileOperatingModel } from '@/lib/profiles/operating-model'
import type { ChatRow } from '@/lib/operations/chat-queue'
import type { ManagerFeedbackItem } from '@/lib/relay/feedback'
import type { CommunicationPreference } from '@/lib/relay/learning'
import type { ScheduleInput } from '@/lib/schedules/model'

/** Outcome events are the only commercial signal tracked today. */
export interface ProfileOutcomeSummary {
  meetings: number
  wins: number
}

export interface ProfileOperatingCenterProps {
  model: ProfileOperatingModel
  canManage: boolean
  canManageTargets: boolean
  reps: Array<{ id: string; name: string }>
  /** Coverage decisions the plan derived for this person's channels. */
  coveragePending?: Record<string, CoveragePending>
  /** Channels with active temporary cover. */
  activeCoverage?: string[]
  /** Operator shift windows for this person's channel profiles. */
  schedules?: ScheduleInput[]
  /** Time-aware operator status per channel profile. */
  operatorStatus?: Record<string, OperatorStatus>
  /** Deep-link anchor (overview · channels · conversations · knowledge · …). */
  initialAnchor?: string
  /** Open the extraction pipeline immediately (deep link from a profile row). */
  autoIntelligence?: boolean
  /** Recent conversations per channel identity, from the canonical chat queue. */
  conversationsByIdentity?: Record<string, ChatRow[]>
  /** Weak-message flags on this person's conversations. */
  feedback?: ManagerFeedbackItem[]
  /** Meetings / wins for the reps who operate this person. */
  outcomes?: ProfileOutcomeSummary
  /** Advisory writing preferences scoped to this person. */
  preferences?: CommunicationPreference[]
}

const ANCHORS = [
  { id: 'overview', label: 'Overview' },
  { id: 'channels', label: 'Channels' },
  { id: 'conversations', label: 'Conversations' },
  { id: 'knowledge', label: 'Knowledge' },
  { id: 'execution', label: 'Execution' },
  { id: 'quality', label: 'Message quality' },
  { id: 'commercial', label: 'Commercial' },
  { id: 'history', label: 'History' },
] as const

function pct(done: number, target: number): number {
  return target > 0 ? Math.min(100, Math.round((done / target) * 100)) : 0
}

function conversationTone(state: ChatRow['state']): OpsTone {
  if (state === 'waiting_on_rep') return 'warning'
  if (state === 'follow_up_due') return 'cobalt'
  if (state === 'closed') return 'success'
  return 'neutral'
}

function conversationLabel(state: ChatRow['state']): string {
  switch (state) {
    case 'waiting_on_rep':
      return 'Needs reply'
    case 'waiting_on_prospect':
      return 'Waiting'
    case 'follow_up_due':
      return 'Follow-up due'
    case 'meeting':
      return 'Meeting'
    case 'closed':
      return 'Closed'
  }
}

function relativeTime(iso: string | null): string {
  if (!iso) return '—'
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return '—'
  const hours = Math.max(0, Math.floor((Date.now() - then) / 3_600_000))
  if (hours < 1) return 'just now'
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return days === 1 ? '1d ago' : `${days}d ago`
}

export function ProfileOperatingCenter({
  model,
  canManage,
  canManageTargets,
  reps,
  coveragePending = {},
  activeCoverage = [],
  schedules = [],
  operatorStatus = {},
  initialAnchor,
  autoIntelligence = false,
  conversationsByIdentity = {},
  feedback = [],
  outcomes,
  preferences = [],
}: ProfileOperatingCenterProps) {
  const router = useRouter()
  const [addChannelOpen, setAddChannelOpen] = useState(false)
  const [transferOpen, setTransferOpen] = useState(false)
  const [quickAssignOpen, setQuickAssignOpen] = useState(false)
  const [intelligenceOpen, setIntelligenceOpen] = useState(autoIntelligence)
  const [manage, setManage] = useState<{ profileId: string; identityId: string; identityName: string; channel: string; primaryRepId: string | null; operators: Array<{ repId: string; repName: string; priority: number }>; backups: Array<{ repId: string; repName: string; priority: number }> } | null>(null)

  const totalTarget = model.channels.reduce((sum, channel) => sum + channel.today.target, 0)
  const totalDone = model.channels.reduce((sum, channel) => sum + channel.today.completed, 0)
  const waiting = Object.values(conversationsByIdentity).flat().filter((row) => row.state === 'waiting_on_rep').length

  useEffect(() => {
    if (!initialAnchor) return
    const el = document.getElementById(`profile-${initialAnchor}`)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [initialAnchor])

  const nav = (id: string) => {
    document.getElementById(`profile-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="space-y-6">
      <OpsPageHeader
        eyebrow="Team / Profiles"
        title={
          <span className="flex items-center gap-3">
            <OpsAvatar name={model.personName} size="lg" presence="success" />
            <span>{model.personName}</span>
          </span>
        }
        description={model.headline}
        meta={
          <>
            {model.channels.map((channel) => (
              <ChannelBadge key={channel.identityId} channel={channel.channel} channelId={channel.channelId} />
            ))}
            <span className="text-[12px] tabular-nums text-ops-stone">{model.businessDate}</span>
            <span className="text-[12px] text-ops-stone">
              {model.channels.length} channel{model.channels.length === 1 ? '' : 's'} · one professional identity
            </span>
          </>
        }
        actions={
          canManage ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setIntelligenceOpen((open) => !open)
                  if (!intelligenceOpen) document.getElementById('profile-knowledge')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }}
                aria-expanded={intelligenceOpen}
                className="inline-flex items-center gap-1.5 rounded-lg bg-ops-surface px-3 py-2 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line transition-colors hover:bg-ops-surface-2"
              >
                <Sparkles className="size-3.5" aria-hidden />
                Update intelligence
              </button>
              <button
                type="button"
                onClick={() => setQuickAssignOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-ops-ink px-3 py-2 text-[12px] font-medium text-ops-canvas transition-transform active:scale-[0.98]"
              >
                <Plus className="size-3.5" aria-hidden />
                Assign work
              </button>
              <AssignTaskButton reps={reps} defaultProfileId={model.personId} />
              <RequestUpdateButton reps={reps} label="Request readiness" title="Confirm access" />
              {model.tasks.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setTransferOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-ops-surface px-3 py-2 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line transition-colors hover:bg-ops-surface-2"
                >
                  Transfer open work
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setAddChannelOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-ops-surface px-3 py-2 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line transition-colors hover:bg-ops-surface-2"
              >
                <Plus className="size-3.5" aria-hidden />
                Add channel
              </button>
            </>
          ) : undefined
        }
      />

      <OpsStatStrip
        label="Profile today"
        items={[
          { key: 'today', label: 'Today', value: `${totalDone} / ${totalTarget}`, hint: `${pct(totalDone, totalTarget)}% of target`, definition: 'Completed targetable lanes today across every channel.' },
          { key: 'channels', label: 'Channels', value: model.channels.length },
          { key: 'tasks', label: 'Open tasks', value: model.tasks.length, tone: model.tasks.length > 0 ? 'warning' : 'success' },
          { key: 'waiting', label: 'Needs reply', value: waiting, tone: waiting > 0 ? 'warning' : 'success' },
          { key: 'readiness', label: 'Readiness gaps', value: model.readinessExceptions.length, tone: model.readinessExceptions.length > 0 ? 'warning' : 'success' },
          { key: 'coverage', label: 'Coverage gaps', value: model.coverageExceptions.length, tone: model.coverageExceptions.length > 0 ? 'warning' : 'success' },
        ]}
      />

      <nav aria-label="Profile sections" className="-mx-1 overflow-x-auto">
        <div className="flex min-w-max gap-0.5 rounded-lg border border-ops-line bg-ops-surface-2 p-0.5">
          {ANCHORS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => nav(item.id)}
              className="rounded-md px-3 py-1.5 text-[12px] text-ops-graphite transition-colors hover:text-ops-ink"
            >
              {item.label}
            </button>
          ))}
        </div>
      </nav>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          <div id="profile-channels" className="scroll-mt-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-medium text-ops-ink">Channels &amp; responsibility</h2>
              <span className="text-[11px] text-ops-stone">one channel, one plan</span>
            </div>
            {model.channels.length === 0 ? (
              <OpsPanel>
                <OpsEmpty
                  title="No channels yet"
                  body="Add LinkedIn, Upwork or Email to begin executing. Knowledge is shared across every channel."
                />
              </OpsPanel>
            ) : (
              model.channels.map((channel) => (
                <ChannelBlock
                  key={channel.identityId}
                  channel={channel}
                  canManage={canManage}
                  canManageTargets={canManageTargets}
                  reps={reps}
                  pending={coveragePending[channel.profileId] ?? null}
                  active={activeCoverage.includes(channel.profileId)}
                  conversations={conversationsByIdentity[channel.identityId] ?? []}
                  businessDate={model.businessDate}
                  onManage={(payload) => setManage(payload)}
                  onSaved={() => router.refresh()}
                />
              ))
            )}
          </div>

          <section id="profile-conversations" className="scroll-mt-6">
            <V4Reveal>
              <OpsPanel>
                <OpsPanelHeader
                  eyebrow="Conversations"
                  title="Recent conversations"
                  hint="from the canonical inbox queue"
                  action={
                    <Link href="/chats?view=all" className="inline-flex items-center gap-1 text-[12px] text-ops-cobalt hover:underline">
                      Open inbox <ArrowUpRight className="size-3.5" aria-hidden />
                    </Link>
                  }
                />
                <ConversationList conversations={Object.values(conversationsByIdentity).flat()} />
              </OpsPanel>
            </V4Reveal>
          </section>

          <section id="profile-knowledge" className="scroll-mt-6">
            <V4Reveal>
              {canManage ? (
                <>
                  <KnowledgeWorkspace model={model} canManage={canManage} />
                  {intelligenceOpen && (
                    <div className="mt-4">
                      <EnrichPanel
                        profileId={model.personId}
                        allowPaste
                        onApplied={() => router.refresh()}
                        onClose={() => setIntelligenceOpen(false)}
                      />
                    </div>
                  )}
                </>
              ) : (
                <OpsPanel>
                  <OpsPanelHeader eyebrow="Knowledge" title="Shared across every channel" />
                  <p className="mt-3 text-[13px] text-ops-graphite">{model.knowledge.summary || model.knowledge.currentRole || 'No knowledge recorded yet.'}</p>
                  {model.knowledge.skills.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {model.knowledge.skills.map((skill) => (
                        <span key={skill} className="rounded-full bg-ops-surface px-2 py-0.5 text-[11px] text-ops-graphite ring-1 ring-ops-line">
                          {skill}
                        </span>
                      ))}
                    </div>
                  )}
                </OpsPanel>
              )}
            </V4Reveal>
          </section>

          <section id="profile-history" className="scroll-mt-6">
            <V4Reveal>
              <OpsPanel>
                <OpsPanelHeader eyebrow="Work history" title="Assignment, coverage and enrichment activity" />
                <HistoryTimeline profileId={model.personId} />
              </OpsPanel>
            </V4Reveal>
          </section>
        </div>

        <aside className="min-w-0 space-y-5">
          <section id="profile-overview" className="scroll-mt-6">
            <OpsPanel>
              <OpsPanelHeader eyebrow="Professional identity" title="Person" />
              <div className="mt-3 flex items-start gap-3">
                <OpsAvatar name={model.personName} size="lg" />
                <div className="min-w-0">
                  <p className="truncate text-[14px] font-medium text-ops-ink">{model.personName}</p>
                  {model.knowledge.currentRole && <p className="truncate text-[12px] text-ops-graphite">{model.knowledge.currentRole}</p>}
                  <p className="mt-0.5 text-[11px] text-ops-stone">{model.channels.length} channel{model.channels.length === 1 ? '' : 's'}</p>
                </div>
              </div>
              {model.summary && <p className="mt-3 text-[12px] leading-relaxed text-ops-graphite">{model.summary}</p>}
              {model.knowledge.skills.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {model.knowledge.skills.slice(0, 8).map((skill) => (
                    <OpsChip key={skill}>{skill}</OpsChip>
                  ))}
                </div>
              )}
            </OpsPanel>
          </section>

          <section className="scroll-mt-6">
            <OpsPanel>
              <OpsPanelHeader eyebrow="Recent activity" title="Latest changes" hint="assignments, coverage and enrichment" />
              <RecentActivity model={model} />
            </OpsPanel>
          </section>

          <section id="profile-execution" className="scroll-mt-6">
            <OpsPanel>
              <OpsPanelHeader eyebrow="Activity targets" title="Today by activity" />
              <TargetSummary model={model} />
            </OpsPanel>
          </section>

          <section id="profile-schedule" className="scroll-mt-6">
            <OpsPanel>
              <OpsPanelHeader eyebrow="Schedule" title="Operator shifts" />
              <div className="mt-3">
                <ScheduleTab model={model} canManage={canManage} reps={reps} schedules={schedules} operatorStatus={operatorStatus} />
              </div>
            </OpsPanel>
          </section>

          <section id="profile-quality" className="scroll-mt-6">
            <OpsPanel>
              <OpsPanelHeader
                eyebrow="Message quality"
                title="Weak-message flags"
                hint="human preference, not an outcome"
                action={
                  <Link href="/manager/feedback" className="inline-flex items-center gap-1 text-[12px] text-ops-cobalt hover:underline">
                    Review <ArrowUpRight className="size-3.5" aria-hidden />
                  </Link>
                }
              />
              <FeedbackSummary items={feedback} />
            </OpsPanel>
          </section>

          <section id="profile-commercial" className="scroll-mt-6">
            <OpsPanel>
              <OpsPanelHeader eyebrow="Commercial" title="Outcome events" hint="business date" />
              <dl className="mt-3 space-y-1.5 text-[13px]">
                <div className="flex items-baseline justify-between gap-2 border-b border-ops-line/50 pb-1">
                  <dt className="text-ops-graphite">Meetings</dt>
                  <dd className="tabular-nums text-ops-ink">{outcomes?.meetings ?? 0}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-2 border-b border-ops-line/50 pb-1">
                  <dt className="text-ops-graphite">Wins</dt>
                  <dd className="tabular-nums text-ops-ink">{outcomes?.wins ?? 0}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="text-ops-graphite">Proposals / agreed / collected</dt>
                  <dd className="text-ops-stone">—</dd>
                </div>
              </dl>
              <p className="mt-2 text-[11px] leading-relaxed text-ops-stone">
                Proposals, agreed value and collected revenue are not tracked yet — shown as an honest dash.
              </p>
            </OpsPanel>
          </section>

          <section className="scroll-mt-6">
            <OpsPanel>
              <OpsPanelHeader eyebrow="Communication" title="Preferences" hint="advisory writing guidance" />
              {preferences.length === 0 ? (
                <p className="mt-3 text-[12px] text-ops-stone">No preferences recorded for this person.</p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {preferences.map((row) => (
                    <li key={row.id} className="text-[12px]">
                      <span className="font-medium text-ops-ink">{row.category}</span>
                      <span className="text-ops-graphite"> · {row.preference}</span>
                    </li>
                  ))}
                </ul>
              )}
            </OpsPanel>
          </section>

          <section className="scroll-mt-6">
            <OpsPanel>
              <OpsPanelHeader eyebrow="Outstanding" title="Issues & open work" />
              <Issues model={model} />
            </OpsPanel>
          </section>
        </aside>
      </div>

      {canManage && (
        <AddChannelDialog
          open={addChannelOpen}
          onClose={() => setAddChannelOpen(false)}
          model={model}
          onSaved={() => {
            setAddChannelOpen(false)
            router.refresh()
          }}
        />
      )}

      {canManage ? (
        <ProfileTransferDialog
          open={transferOpen}
          onClose={() => setTransferOpen(false)}
          profileId={model.personId}
          profileName={model.personName}
          reps={reps}
        />
      ) : null}

      <QuickAssignDrawer
        open={quickAssignOpen}
        onClose={() => setQuickAssignOpen(false)}
        reps={reps}
        profiles={[{ id: model.personId, name: model.personName }]}
        identities={model.channels.map((channel) => ({
          id: channel.identityId,
          profileId: channel.profileId,
          channel: channel.channel,
          channelId: channel.channelId,
          name: channel.identityName,
        }))}
        canManageTargets={canManageTargets}
        initialMode="requirement"
        initialProfileId={model.personId}
      />

      {canManage && manage && (
        <ManagePeopleDialog
          profileId={manage.profileId}
          identityId={manage.identityId}
          identityName={manage.identityName}
          channel={manage.channel}
          primaryRepId={manage.primaryRepId}
          operators={manage.operators}
          backups={manage.backups}
          reps={reps}
          onClose={() => setManage(null)}
        />
      )}
    </div>
  )
}

function ChannelBlock({
  channel,
  canManage,
  canManageTargets,
  reps,
  pending,
  active,
  conversations,
  businessDate,
  onManage,
  onSaved,
}: {
  channel: ProfileOperatingModel['channels'][number]
  canManage: boolean
  canManageTargets: boolean
  reps: Array<{ id: string; name: string }>
  pending: CoveragePending | null
  active: boolean
  conversations: ChatRow[]
  businessDate: string
  onManage: (payload: {
    profileId: string
    identityId: string
    identityName: string
    channel: string
    primaryRepId: string | null
    operators: Array<{ repId: string; repName: string; priority: number }>
    backups: Array<{ repId: string; repName: string; priority: number }>
  }) => void
  onSaved: () => void
}) {
  const primary = channel.primaryRepName
  const [editing, setEditing] = useState(false)
  return (
    <OpsPanel>
      <OpsPanelHeader
        eyebrow="Channel"
        title={<ChannelBadge channel={channel.channel} channelId={channel.channelId} />}
        hint={channel.identityName}
        action={
          <Link
            href={`/workspace/${channel.identityId}`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-ops-ink px-3 py-1.5 text-[12px] font-medium text-ops-surface transition-transform active:scale-[0.98]"
          >
            Open workspace <ArrowUpRight className="size-3.5" aria-hidden />
          </Link>
        }
      />

      <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <OpsRing
            value={pct(channel.today.completed, channel.today.target)}
            size={72}
            stroke={7}
            tone={channel.today.target === 0 ? 'cobalt' : channel.today.completed >= channel.today.target ? 'success' : 'accent'}
            label={`${pct(channel.today.completed, channel.today.target)} percent of today's channel target`}
          >
            <span className="text-[14px] font-medium leading-none tabular-nums text-ops-ink">
              {channel.today.completed}/{channel.today.target}
            </span>
          </OpsRing>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-[0.12em] text-ops-stone">Today</p>
            <p className="mt-0.5 truncate text-[13px] text-ops-ink">
              {primary ?? <span className="text-ops-warning">Unassigned</span>}
            </p>
            <p className="mt-0.5 text-[11px] tabular-nums text-ops-stone">
              {channel.today.completed} / {channel.today.target} ·{' '}
              {Math.max(0, channel.today.target - channel.today.completed)} remaining
            </p>
            <div className="mt-1 flex flex-wrap gap-1">
              <OpsChip tone="accent">Primary</OpsChip>
              {channel.operators.map((row) => (
                <OpsChip key={`op-${row.repId}`} tone="cobalt">{row.repName}</OpsChip>
              ))}
              {channel.backups.map((row) => (
                <OpsChip key={`bk-${row.repId}`}>{row.repName}</OpsChip>
              ))}
            </div>
          </div>
        </div>
        <div className="min-w-0 flex-1 space-y-0.5 sm:border-l sm:border-ops-line sm:pl-4">
          {channel.targets.length === 0 ? (
            <p className="text-[12px] text-ops-stone">No activity target configured for this channel.</p>
          ) : (
            channel.targets.map((target) => (
              <OpsBarRow
                key={target.activityType}
                label={activityLabel(target.activityType as ActivityType)}
                value={target.completedCount}
                max={Math.max(1, target.targetCount)}
                tone={target.targetCount === 0 ? 'cobalt' : target.completedCount >= target.targetCount ? 'success' : 'accent'}
                valueLabel={`${target.completedCount} / ${target.targetCount}${target.targetCount > 0 ? ` · ${Math.max(0, target.targetCount - target.completedCount)} remaining` : ''}`}
              />
            ))
          )}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ops-stone">
        <span>
          Access{' '}
          {channel.readiness.length === 0 ? (
            'No operators'
          ) : channel.readiness.every((row) => row.ready) ? (
            <span className="text-ops-success">Confirmed</span>
          ) : (
            <span className="text-ops-warning">
              {channel.readiness.filter((row) => row.ready).length} of {channel.readiness.length} confirmed
            </span>
          )}
        </span>
        <span>
          Coverage{' '}
          {channel.activeCoverage.length > 0
            ? `Covered by ${channel.activeCoverage.map((row) => row.coveringRepName).join(', ')}`
            : 'None'}
        </span>
        {channel.url && (
          <a href={channel.url} target="_blank" rel="noreferrer" className="truncate text-ops-cobalt hover:underline">
            {channel.url}
          </a>
        )}
      </div>

      {channel.contributions.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ops-stone">
          <span className="uppercase tracking-[0.12em]">Working now</span>
          {channel.contributions.map((row) => (
            <span key={row.repId}>
              {row.repName} <span className="tabular-nums text-ops-ink">{row.completedCount}</span>
            </span>
          ))}
        </div>
      )}

      {conversations.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ops-stone">
          <MessageSquareText className="size-3.5" aria-hidden />
          {conversations.length} open conversation{conversations.length === 1 ? '' : 's'}
          {conversations.filter((row) => row.state === 'waiting_on_rep').length > 0 && (
            <span className="text-ops-warning">
              {conversations.filter((row) => row.state === 'waiting_on_rep').length} need reply
            </span>
          )}
        </div>
      )}

      {canManageTargets || canManage ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-ops-line/70 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            {canManageTargets ? (
              <button
                type="button"
                aria-expanded={editing}
                onClick={() => setEditing((value) => !value)}
                className="inline-flex items-center gap-1 rounded-lg bg-ops-surface px-2.5 py-1.5 text-[11px] font-medium text-ops-ink ring-1 ring-ops-line transition-colors hover:bg-ops-surface-2"
              >
                {editing ? 'Close targets' : 'Edit targets'}
              </button>
            ) : null}
            {canManage ? (
              <button
                type="button"
                onClick={() =>
                  onManage({
                    profileId: channel.profileId,
                    identityId: channel.identityId,
                    identityName: channel.identityName,
                    channel: channel.channel,
                    primaryRepId: channel.primaryRepId,
                    operators: channel.operators,
                    backups: channel.backups,
                  })
                }
                className="inline-flex items-center gap-1 rounded-lg bg-ops-surface px-2.5 py-1.5 text-[11px] font-medium text-ops-ink ring-1 ring-ops-line transition-colors hover:bg-ops-surface-2"
              >
                Manage people
              </button>
            ) : null}
          </div>
          <span className="text-[11px] text-ops-stone">Primary, operators and backups</span>
        </div>
      ) : null}

      {editing && canManageTargets ? (
        <div className="mt-3 rounded-xl bg-ops-surface-2 p-3 ring-1 ring-ops-line/70">
          <ChannelTargetEditor
            identityId={channel.identityId}
            reps={reps}
            showSeats={canManage}
            showSchedule
            businessDate={businessDate}
            onSaved={onSaved}
            account={{ label: channel.identityName, url: channel.url, identifier: channel.identityName }}
          />
        </div>
      ) : null}

      {canManage && <CoverageActions profileId={channel.profileId} pending={pending} active={active} />}
    </OpsPanel>
  )
}

function ConversationList({ conversations }: { conversations: ChatRow[] }) {
  if (conversations.length === 0) {
    return (
      <div className="mt-3">
        <OpsEmpty title="No recent conversations" body="Conversations on this person's channels appear here." />
      </div>
    )
  }
  const rows = [...conversations]
    .sort((a, b) => (b.ageHours ?? -1) - (a.ageHours ?? -1))
    .slice(0, 8)
  return (
    <ul className="mt-3 divide-y divide-ops-line/70">
      {rows.map((row) => (
        <li key={row.leadId}>
          <Link href={row.href} className="flex items-center justify-between gap-3 py-2.5 text-[13px] hover:underline">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-ops-ink">{row.person || row.company || 'Conversation'}</span>
              <span className="block truncate text-[11px] text-ops-stone">
                {row.profileName ?? '—'} · {relativeTime(row.lastInboundAt ?? row.lastOutboundAt)}
              </span>
            </span>
            <OpsChip tone={conversationTone(row.state)}>{conversationLabel(row.state)}</OpsChip>
          </Link>
        </li>
      ))}
    </ul>
  )
}

function RecentActivity({ model }: { model: ProfileOperatingModel }) {
  if (model.history.length === 0) {
    return <p className="mt-3 text-[12px] text-ops-stone">No recorded activity yet.</p>
  }
  return (
    <ul className="mt-3 space-y-2">
      {model.history.slice(0, 6).map((entry, index) => (
        <li key={`${entry.kind}-${entry.at}-${index}`} className="flex items-baseline justify-between gap-3 text-[12px]">
          <span className="min-w-0 flex-1 truncate text-ops-graphite">{entry.detail}</span>
          <span className="shrink-0 text-[11px] tabular-nums text-ops-stone">{relativeTime(entry.at)}</span>
        </li>
      ))}
    </ul>
  )
}

function TargetSummary({ model }: { model: ProfileOperatingModel }) {
  const byActivity = useMemo(() => {
    const map = new Map<string, { target: number; completed: number }>()
    for (const channel of model.channels) {
      for (const target of channel.targets) {
        const entry = map.get(target.activityType) ?? { target: 0, completed: 0 }
        entry.target += target.targetCount
        entry.completed += target.completedCount
        map.set(target.activityType, entry)
      }
    }
    return [...map.entries()].sort((a, b) => b[1].target - a[1].target)
  }, [model.channels])

  if (byActivity.length === 0) {
    return <p className="mt-3 text-[12px] text-ops-stone">No activity targets configured for this person.</p>
  }
  return (
    <ul className="mt-3 space-y-1.5">
      {byActivity.map(([activity, value]) => (
        <li key={activity} className="flex items-baseline justify-between gap-2 text-[12px]">
          <span className="truncate text-ops-graphite">{activityLabel(activity as ActivityType)}</span>
          <span className="tabular-nums text-ops-ink">
            {value.completed} <span className="text-ops-stone">/ {value.target}</span>
          </span>
          <span className="tabular-nums text-ops-stone">{Math.max(0, value.target - value.completed)} left</span>
        </li>
      ))}
    </ul>
  )
}

function FeedbackSummary({ items }: { items: ManagerFeedbackItem[] }) {
  const open = items.filter((item) => item.status === 'OPEN').length
  if (items.length === 0) {
    return <p className="mt-3 text-[12px] text-ops-stone">No weak-message flags on this person&apos;s conversations.</p>
  }
  return (
    <div className="mt-3 space-y-2">
      <p className="text-[12px] text-ops-graphite">
        <span className="tabular-nums text-ops-ink">{items.length}</span> flag{items.length === 1 ? '' : 's'} ·{' '}
        <span className={cn('tabular-nums', open > 0 ? 'text-ops-warning' : 'text-ops-success')}>{open} open</span>
      </p>
      <ul className="space-y-2">
        {items.slice(0, 4).map((item) => (
          <li key={item.id} className="rounded-lg bg-ops-surface px-3 py-2 ring-1 ring-ops-line/70">
            <p className="truncate text-[12px] text-ops-ink">{item.messageSnippet || 'Flagged message'}</p>
            <p className="mt-0.5 text-[11px] text-ops-stone">
              {item.repName} · {item.category ?? item.signalType} · {item.status.toLowerCase()}
            </p>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * Add a channel under the existing person. The canonical revenue-identity
 * writer links the channel to `model.personId`, so this can never create a
 * second person or a second profile writer.
 */
function AddChannelDialog({
  open,
  onClose,
  model,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  model: ProfileOperatingModel
  onSaved: () => void
}) {
  const existing = new Set(model.channels.map((row) => row.channel))
  const available = (['linkedin', 'direct_apply', 'easy_apply', 'upwork', 'email'] as const).filter((row) => !existing.has(row))
  const [channel, setChannel] = useState<string>(available[0] ?? '')
  const [identityName, setIdentityName] = useState('')
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const selected = channel || (available[0] ?? '')

  async function save() {
    if (!identityName.trim()) {
      setError('Identity name is required')
      return
    }
    if (!selected) {
      setError('This person already has every available channel.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const slug = `${identityName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${selected}`
      const res = await fetch('/api/admin/revenue-identities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identityName: identityName.trim(),
          slug,
          channel: selected,
          profileUrl: url.trim() || null,
          profileId: model.personId,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error((body as { error?: string }).error || 'Could not add the channel')
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the channel')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Add a channel to ${model.personName}`}
      description="The channel reuses this person's knowledge. Adding a channel never creates another person."
      className="max-w-md"
    >
      <div className="space-y-3">
        <label className="block space-y-1">
          <span className="text-[12px] font-medium text-ops-graphite">Channel</span>
          <select
            value={selected}
            onChange={(event) => setChannel(event.target.value)}
            className="w-full rounded-lg border border-ops-line bg-ops-surface px-3 py-2 text-[13px] text-ops-ink"
          >
            {available.length === 0 ? (
              <option value="" disabled>Every channel already exists</option>
            ) : (
              available.map((row) => (
                <option key={row} value={row} className="capitalize">{row.replace(/_/g, ' ')}</option>
              ))
            )}
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-[12px] font-medium text-ops-graphite">Identity name</span>
          <input
            value={identityName}
            onChange={(event) => setIdentityName(event.target.value)}
            placeholder={model.personName}
            className="w-full rounded-lg border border-ops-line bg-ops-surface px-3 py-2 text-[13px] text-ops-ink"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-[12px] font-medium text-ops-graphite">Profile URL (optional)</span>
          <input
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://…"
            className="w-full rounded-lg border border-ops-line bg-ops-surface px-3 py-2 text-[13px] text-ops-ink"
          />
        </label>
        {error && (
          <p role="alert" className="text-[12px] text-ops-danger">{error}</p>
        )}
      </div>
      <DialogActions className="mt-5">
        <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="button" onClick={() => void save()} disabled={busy}>
          {busy ? 'Adding…' : 'Add channel'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

function Issues({ model }: { model: ProfileOperatingModel }) {
  if (model.readinessExceptions.length === 0 && model.coverageExceptions.length === 0 && model.tasks.length === 0) {
    return (
      <div className="mt-3">
        <OpsEmpty title="Nothing outstanding" body="Readiness, coverage and open work are all clear." />
      </div>
    )
  }
  return (
    <ul className="mt-3 space-y-2 text-[12px]">
      {model.coverageExceptions.map((row) => (
        <li key={`coverage-${row.identityId}`} className="flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-ops-ink">{row.channel}</span>
          <OpsChip tone="warning">{row.reason}</OpsChip>
        </li>
      ))}
      {model.readinessExceptions.map((row) => (
        <li key={`readiness-${row.repId}`} className="flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-ops-ink">{row.repName}</span>
          <ResponsibilityStatus status="ACCESS_NEEDED" />
        </li>
      ))}
      {model.tasks.slice(0, 5).map((task) => (
        <li key={task.id}>
          <Link href={`/tasks?task=assigned:${task.id}`} className="flex items-center justify-between gap-2 text-ops-ink hover:underline">
            <span className="min-w-0 flex-1 truncate">{task.title}</span>
            <span className={cn('shrink-0 text-[11px]', task.status === 'WAITING' ? 'text-ops-warning' : 'text-ops-stone')}>{task.status}</span>
          </Link>
        </li>
      ))}
      {model.tasks.length > 5 && <li className="text-ops-stone">+{model.tasks.length - 5} more open tasks</li>}
    </ul>
  )
}
