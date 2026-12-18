'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  ArrowLeft,
  Wand2,
  Scissors,
  Target,
  UserCheck,
  ClipboardCheck,
  Save,
  Copy,
  Check,
  Undo2,
  AlertTriangle,
  ChevronRight,
  ShieldCheck,
  RefreshCw,
  History,
} from 'lucide-react'
import { cn } from 'cn'
import type { ScreeningQuestionsState } from '@/lib/domain/types'
import { resolveScreeningQuestions } from '@/lib/upwork/screening-state'
import { FreshnessBadge, ThreeConceptMatch, ScoreBar } from '@/components/upwork-os/display'

interface Candidate {
  profileId: string
  name: string
  suitability: number
  attractiveness: number
  confidence: number
  recommendation: string
  eligible: boolean
  keywordOnly: boolean
  reasons: string[]
  missing: string[]
}

interface VariantOption {
  id: string
  title: string | null
  appliedAt: string | null
  createdAt: string
}

interface HistoryVersion {
  id: string
  proposalText: string
  screeningAnswers: Array<{ question: string; answer: string }>
  profileId: string | null
  createdAt: string
}

interface Props {
  jobId: string
  jobTitle: string
  jobDescription: string
  requiredSkills: string[]
  screeningQuestions: string[]
  screeningQuestionsState?: ScreeningQuestionsState
  applicationRequirements: string[]
  freshness: { state: string; reason: string; ageMinutes: number | null; postedAt?: string | null; minutesRemaining?: number | null } | null
  candidates: Candidate[]
  profileOptions: Array<{ profileId: string; name: string }>
  variants: VariantOption[]
  savedDraft: string | null
  savedScreeningAnswers: Array<{ question: string; answer: string }>
  versionCount: number
  application: { submittedAt: string | null; connectsSpent: number | null; id?: string | null } | null
  bestProfileId: string | null
}

const APPROACHES = [
  { key: 'concise', label: 'Concise and direct' },
  { key: 'technical', label: 'Technical expert' },
  { key: 'consultative', label: 'Consultative' },
  { key: 'leadership', label: 'Leadership-oriented' },
  { key: 'problem', label: 'Problem-solving' },
  { key: 'portfolio', label: 'Portfolio-led' },
  { key: 'longterm', label: 'Long-term collaboration' },
]

const APPROACH_LABEL = new Map(APPROACHES.map((a) => [a.key, a.label]))

export function ProposalStudio(props: Props) {
  const { jobId, screeningQuestions } = props
  const router = useRouter()
  const screening = resolveScreeningQuestions(props.screeningQuestionsState, screeningQuestions)
  const [text, setText] = useState(props.savedDraft ?? '')
  const [answers, setAnswers] = useState<Array<{ question: string; answer: string }>>(
    props.savedScreeningAnswers.length > 0
      ? props.savedScreeningAnswers
      : screeningQuestions.map((question) => ({ question, answer: '' })),
  )
  const [questionDraft, setQuestionDraft] = useState('')
  const [savingQuestions, setSavingQuestions] = useState(false)
  const [profileId, setProfileId] = useState(props.bestProfileId ?? props.profileOptions[0]?.profileId ?? '')
  const [variantId, setVariantId] = useState('')
  const [agencyAuthorized, setAgencyAuthorized] = useState(false)
  const [agencyName, setAgencyName] = useState('')
  const [deliveryProfileId, setDeliveryProfileId] = useState('')
  const [approach, setApproach] = useState('concise')
  const [instruction, setInstruction] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [pendingDraft, setPendingDraft] = useState<string | null>(null)
  const [pendingApproach, setPendingApproach] = useState<string | null>(null)
  const [undoStack, setUndoStack] = useState<string[]>([])
  const [versions, setVersions] = useState<HistoryVersion[]>([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [attestOpen, setAttestOpen] = useState(false)
  const [attestError, setAttestError] = useState<string | null>(null)
  const [attestAt, setAttestAt] = useState('')
  const [review, setReview] = useState<{ scores: Record<string, number>; issues: Array<{ code: string; message: string; action: string; severity: string }>; blocking: boolean; summary: string } | null>(null)
  const [activeTab, setActiveTab] = useState<'write' | 'screening'>('write')

  const selectedCandidate = props.candidates.find((c) => c.profileId === profileId) ?? null
  const wordCount = useMemo(() => text.trim().split(/\s+/).filter(Boolean).length, [text])
  const profileVariants = useMemo(
    () => props.variants.filter((variant) => !variant.appliedAt),
    [props.variants],
  )

  // Saved versions are history, never an application. Restoring one is a
  // deliberate rep action and pushes the current text onto the undo stack.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(`/api/upwork/jobs/${jobId}/draft`)
        if (!res.ok) return
        const data = await res.json()
        if (!cancelled && Array.isArray(data.versions)) setVersions(data.versions)
      } catch {
        // History is a convenience; a load failure must not block writing.
      }
    })()
    return () => { cancelled = true }
  }, [jobId])

  function pushHistory(next: string) {
    setUndoStack((list) => [...list.slice(-19), text])
    setText(next)
  }

  async function generate(direction?: string, overrideApproach?: string) {
    if (busy) return
    const usedApproach = overrideApproach ?? approach
    setBusy('generate')
    setMessage(null)
    try {
      const res = await fetch(`/api/upwork/jobs/${jobId}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: profileId || undefined,
          approach: usedApproach,
          instruction: direction ?? instruction,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Generation failed.')
      setPendingDraft(data.draft.text)
      setPendingApproach(usedApproach)
      if (data.draft.questionAnswers?.length) {
        setAnswers((current) => {
          const byQuestion = new Map<string, string>(
            data.draft.questionAnswers.map((a: { question: string; answer: string }): [string, string] => [a.question.trim().toLowerCase(), a.answer]),
          )
          return current.map((row) => byQuestion.has(row.question.trim().toLowerCase()) ? { ...row, answer: byQuestion.get(row.question.trim().toLowerCase())! } : row)
        })
      }
      setMessage('A new draft is ready. Apply it to replace the editor, or discard it — your edits are never overwritten silently.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Generation failed.')
    } finally {
      setBusy(null)
    }
  }

  function generateAlternative() {
    const index = APPROACHES.findIndex((option) => option.key === approach)
    const alternative = APPROACHES[(index + 1) % APPROACHES.length]
    setApproach(alternative.key)
    void generate(`Write this as an alternative ${alternative.label.toLowerCase()} proposal for the same job. Keep every fact grounded; change the positioning and opening.`)
  }

  function applyPending() {
    if (pendingDraft == null) return
    pushHistory(pendingDraft)
    setPendingDraft(null)
    setPendingApproach(null)
  }

  function restoreVersion(version: HistoryVersion) {
    pushHistory(version.proposalText)
    if (version.screeningAnswers?.length) setAnswers(version.screeningAnswers)
    setMessage('Saved version restored into the editor. It is not an application until you record one.')
  }

  function undo() {
    setUndoStack((list) => {
      if (list.length === 0) return list
      const previous = list[list.length - 1]
      setText(previous)
      return list.slice(0, -1)
    })
  }

  async function reviewQuality() {
    if (busy) return
    setBusy('review')
    setMessage(null)
    try {
      const res = await fetch('/api/upwork-os/proposals/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId, text, profileId: profileId || undefined, screeningAnswers: answers }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Review failed.')
      setReview(data.review)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Review failed.')
    } finally {
      setBusy(null)
    }
  }

  async function recordQuestions() {
    const questions = questionDraft.split('\n').map((line) => line.trim()).filter(Boolean)
    if (questions.length === 0 || savingQuestions) return
    setSavingQuestions(true)
    setMessage(null)
    try {
      const res = await fetch(`/api/upwork/jobs/${jobId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ screeningQuestions: questions }),
      })
      if (!res.ok) throw new Error('Save failed')
      setAnswers(questions.map((question) => ({ question, answer: '' })))
      setQuestionDraft('')
      router.refresh()
    } catch {
      setMessage('Could not save the screening questions.')
    } finally {
      setSavingQuestions(false)
    }
  }

  async function saveDraft() {
    if (busy) return
    setBusy('save')
    setMessage(null)
    try {
      const res = await fetch(`/api/upwork/jobs/${jobId}/draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proposalText: text, screeningAnswers: answers, profileId: profileId || undefined }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Could not save the draft.')
      if (data.version) {
        setVersions((list) => [data.version, ...list.filter((item) => item.id !== data.version.id)].slice(0, 20))
      }
      setMessage('Draft version saved. It is not an application.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save the draft.')
    } finally {
      setBusy(null)
    }
  }

  async function markApplied(submittedAt?: string) {
    if (busy) return
    const connects = window.prompt('Connects actually spent on this submission (integer)', '0')
    if (connects == null) return
    const spent = Math.max(0, Math.min(10_000, Math.round(Number(connects) || 0)))
    setBusy('apply')
    setMessage(null)
    try {
      const res = await fetch(`/api/upwork/jobs/${jobId}/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          proposalText: text,
          screeningAnswers: answers,
          connectsSpent: spent,
          profileId: profileId || undefined,
          submittedAt: submittedAt ?? undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        const errorText = data.error ?? 'Could not record the application.'
        // A past-cutoff job is only recordable with the real submission time.
        // Offer the attestation instead of silently dropping the confirmation.
        if (res.status === 400 && /rapid window/.test(errorText)) {
          const postedMs = props.freshness?.postedAt ? Date.parse(props.freshness.postedAt) : NaN
          const fallback = Number.isFinite(postedMs)
            ? new Date(postedMs + 20 * 60_000)
            : new Date(Date.now() - 31 * 60_000)
          setAttestAt(fallback.toISOString().slice(0, 16))
          setAttestError(errorText)
          setAttestOpen(true)
          return
        }
        throw new Error(errorText)
      }
      if (!data.alreadyApplied) {
        // Tie the confirmed submission to the profile version actually used.
        // A failure here must never undo the recorded application.
        try {
          await fetch(`/api/upwork-os/jobs/${jobId}/submission-profile`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              applicationId: data.application?.id ?? null,
              profileId: profileId || null,
              profileVariantId: variantId || null,
              proposalVersionId: data.application?.proposalVersionId ?? null,
              proposalApproach: approach,
              connectsSpent: spent,
              applicantProfileId: profileId || null,
              agencyAuthorized,
              agencyName: agencyName || null,
              deliveryProfileId: deliveryProfileId || null,
            }),
          })
        } catch {
          // The canonical application is already recorded; the variant link is
          // a secondary association and is surfaced as missing if it fails.
        }
      }
      setMessage(data.alreadyApplied ? 'This job already has a recorded application.' : 'Submission recorded. Connects are now counted from this confirmed row.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not record the application.')
    } finally {
      setBusy(null)
    }
  }

  const quickDirections = [
    { key: 'opening', label: 'Improve opening', icon: Target, prompt: 'Rewrite only the opening so it proves I read this specific job. Keep the rest unchanged.' },
    { key: 'shorter', label: 'Make shorter', icon: Scissors, prompt: 'Cut this to under 140 words without losing the specific proof or the client’s problem.' },
    { key: 'specific', label: 'Make more specific', icon: ShieldCheck, prompt: 'Replace generalities with specific, verifiable details from the profile and proof. Keep every fact grounded.' },
    { key: 'experience', label: 'Add relevant experience', icon: UserCheck, prompt: 'Add one relevant, attributable example from the approved proof that matches this job’s core requirement.' },
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <Link href={`/upwork/${jobId}`} className="inline-flex items-center gap-1 text-[12px] text-ops-graphite hover:text-ops-ink">
            <ArrowLeft className="size-3.5" aria-hidden /> Back to job
          </Link>
          <h1 className="mt-1 truncate text-[22px] font-medium tracking-[-0.02em] text-ops-ink">Proposal Studio</h1>
          <p className="mt-0.5 truncate text-[12px] text-ops-graphite">{props.jobTitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {props.freshness ? <FreshnessBadge freshness={props.freshness} /> : null}
          <span className="rounded-full bg-ops-surface px-3 py-1 text-[11px] text-ops-graphite ring-1 ring-ops-line">{props.versionCount} saved version(s)</span>
        </div>
      </div>

      {message ? (
        <div role="status" className="rounded-xl bg-ops-cobalt/5 px-4 py-3 text-[13px] text-ops-cobalt ring-1 ring-ops-cobalt/20">{message}</div>
      ) : null}

      {attestOpen ? (
        <div className="rounded-xl bg-ops-warning/5 px-4 py-3 ring-1 ring-ops-warning/20" role="alert">
          <p className="text-[13px] text-ops-warning">{attestError}</p>
          <p className="mt-1 text-[12px] text-ops-graphite">
            If you already submitted on Upwork before the cutoff, record the actual submission time. A false time is a false claim.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label htmlFor="attest-submitted-at" className="text-[11px] text-ops-graphite">Actual submission time</label>
            <input
              id="attest-submitted-at"
              type="datetime-local"
              value={attestAt}
              onChange={(event) => setAttestAt(event.target.value)}
              className="rounded-md border border-ops-line bg-ops-surface px-2 py-1 text-[12px] text-ops-ink"
            />
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => {
                const parsed = Date.parse(attestAt)
                if (!Number.isFinite(parsed)) {
                  setMessage('Enter a valid submission time.')
                  return
                }
                void markApplied(new Date(parsed).toISOString())
              }}
              className="rounded-full bg-ops-ink px-3.5 py-1.5 text-[12px] font-medium text-ops-surface disabled:opacity-50"
            >
              Record with this time
            </button>
            <button
              type="button"
              onClick={() => { setAttestOpen(false); setAttestError(null) }}
              className="rounded-full bg-ops-surface px-3.5 py-1.5 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {pendingDraft != null ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-ops-warning/5 px-4 py-3 ring-1 ring-ops-warning/20">
          <p className="text-[13px] text-ops-warning">
            A generated draft is waiting ({pendingApproach ? APPROACH_LABEL.get(pendingApproach) ?? pendingApproach : 'current approach'}). Applying it will replace the editor contents.
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={applyPending} className="rounded-full bg-ops-ink px-3.5 py-1.5 text-[12px] font-medium text-ops-surface">Apply draft</button>
            <button type="button" onClick={() => setPendingDraft(null)} className="rounded-full bg-ops-surface px-3.5 py-1.5 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line">Discard</button>
          </div>
        </div>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-12">
        {/* Left: job context */}
        <aside className="space-y-4 xl:col-span-3">
          <section className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
            <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
              <h2 className="text-[12px] font-medium text-ops-ink">The job</h2>
              <p className="mt-2 line-clamp-6 text-[12px] leading-relaxed text-ops-graphite">{props.jobDescription}</p>
              {props.requiredSkills.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {props.requiredSkills.map((skill) => (
                    <span key={skill} className="rounded-full bg-ops-surface px-2 py-0.5 text-[10px] text-ops-graphite ring-1 ring-ops-line">{skill}</span>
                  ))}
                </div>
              )}
              {props.applicationRequirements.length > 0 && (
                <div className="mt-3 border-t border-ops-line pt-3">
                  <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Client instructions</p>
                  <ul className="mt-1.5 space-y-1 text-[11px] text-ops-graphite">
                    {props.applicationRequirements.map((req) => <li key={req}>· {req}</li>)}
                  </ul>
                </div>
              )}
            </div>
          </section>

          <section className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
            <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
              <h2 className="text-[12px] font-medium text-ops-ink">Organization match</h2>
              {selectedCandidate ? (
                <div className="mt-3">
                  <ThreeConceptMatch candidate={selectedCandidate} />
                  {selectedCandidate.keywordOnly && (
                    <p className="mt-2 rounded-lg bg-ops-warning/10 px-2.5 py-2 text-[11px] text-ops-warning ring-1 ring-ops-warning/20">
                      Keyword overlap only — role evidence is missing. Choose a stronger candidate or acknowledge the gap.
                    </p>
                  )}
                  {selectedCandidate.missing.length > 0 && (
                    <ul className="mt-2 space-y-0.5">
                      {selectedCandidate.missing.slice(0, 3).map((item) => <li key={item} className="text-[11px] text-ops-graphite">· {item}</li>)}
                    </ul>
                  )}
                </div>
              ) : (
                <p className="mt-2 text-[12px] text-ops-graphite">Select a profile to see its independent fit.</p>
              )}
            </div>
          </section>
        </aside>

        {/* Center: the proposal */}
        <section className="xl:col-span-6">
          <div className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
            <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-1 rounded-full bg-ops-surface p-0.5 ring-1 ring-ops-line" role="tablist" aria-label="Proposal editor">
                  <button type="button" role="tab" aria-selected={activeTab === 'write'} onClick={() => setActiveTab('write')} className={cn('rounded-full px-3 py-1 text-[12px] font-medium', activeTab === 'write' ? 'bg-ops-ink text-ops-surface' : 'text-ops-graphite')}>Proposal</button>
                  <button type="button" role="tab" aria-selected={activeTab === 'screening'} onClick={() => setActiveTab('screening')} className={cn('rounded-full px-3 py-1 text-[12px] font-medium', activeTab === 'screening' ? 'bg-ops-ink text-ops-surface' : 'text-ops-graphite')}>
                    Screening {screening.state === 'known_present' ? `(${screeningQuestions.length})` : ''}
                  </button>
                </div>
                <span className="text-[11px] tabular-nums text-ops-stone">{wordCount} words</span>
              </div>

              {activeTab === 'write' ? (
                <>
                  <textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    rows={16}
                    placeholder="Generate a proposal, or write your own. Every claim must be grounded in the profile or approved proof."
                    className="mt-3 w-full resize-y rounded-xl bg-ops-surface px-4 py-3 text-[13px] leading-relaxed text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                  />
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => void generate()} disabled={busy != null} className="inline-flex items-center gap-1.5 rounded-full bg-ops-ink px-4 py-2 text-[12px] font-medium text-ops-surface transition-transform active:scale-[0.98] disabled:opacity-60">
                      <Wand2 className="size-3.5" aria-hidden /> {busy === 'generate' ? 'Generating…' : 'Generate'}
                    </button>
                    <button type="button" onClick={generateAlternative} disabled={busy != null} className="inline-flex items-center gap-1.5 rounded-full bg-ops-surface px-3 py-2 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line hover:bg-ops-surface-2 disabled:opacity-60">
                      <RefreshCw className="size-3.5" aria-hidden /> Alternative approach
                    </button>
                    <button type="button" onClick={undo} disabled={undoStack.length === 0} className="inline-flex items-center gap-1.5 rounded-full bg-ops-surface px-3 py-2 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line hover:bg-ops-surface-2 disabled:opacity-50">
                      <Undo2 className="size-3.5" aria-hidden /> Undo
                    </button>
                    <button type="button" onClick={() => setHistoryOpen((open) => !open)} aria-expanded={historyOpen} className="inline-flex items-center gap-1.5 rounded-full bg-ops-surface px-3 py-2 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line hover:bg-ops-surface-2">
                      <History className="size-3.5" aria-hidden /> History ({versions.length})
                    </button>
                    <button type="button" onClick={() => void navigator.clipboard?.writeText(text).catch(() => {})} className="inline-flex items-center gap-1.5 rounded-full bg-ops-surface px-3 py-2 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line hover:bg-ops-surface-2">
                      <Copy className="size-3.5" aria-hidden /> Copy
                    </button>
                    <button type="button" onClick={() => void saveDraft()} disabled={busy != null} className="inline-flex items-center gap-1.5 rounded-full bg-ops-surface px-3 py-2 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line hover:bg-ops-surface-2 disabled:opacity-60">
                      <Save className="size-3.5" aria-hidden /> Save draft
                    </button>
                    <button type="button" onClick={() => void reviewQuality()} disabled={busy != null} className="inline-flex items-center gap-1.5 rounded-full bg-ops-surface px-3 py-2 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line hover:bg-ops-surface-2 disabled:opacity-60">
                      <ClipboardCheck className="size-3.5" aria-hidden /> Review quality
                    </button>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {quickDirections.map((direction) => {
                      const Icon = direction.icon
                      return (
                        <button
                          key={direction.key}
                          type="button"
                          onClick={() => void generate(direction.prompt)}
                          disabled={busy != null}
                          className="inline-flex items-center gap-1 rounded-full bg-ops-surface px-2.5 py-1 text-[11px] font-medium text-ops-graphite ring-1 ring-ops-line hover:text-ops-ink disabled:opacity-60"
                        >
                          <Icon className="size-3" aria-hidden /> {direction.label}
                        </button>
                      )
                    })}
                  </div>

                  {historyOpen && (
                    <div className="mt-3 rounded-xl bg-ops-surface px-3.5 py-3 ring-1 ring-ops-line">
                      <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Saved versions</p>
                      {versions.length === 0 ? (
                        <p className="mt-2 text-[12px] text-ops-graphite">No saved versions yet. Save a draft to keep one.</p>
                      ) : (
                        <ul className="mt-2 space-y-2">
                          {versions.slice(0, 8).map((version) => (
                            <li key={version.id} className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-[12px] text-ops-ink">{new Date(version.createdAt).toLocaleString()} · {version.proposalText.trim().split(/\s+/).filter(Boolean).length} words</p>
                                <p className="line-clamp-2 text-[11px] text-ops-graphite">{version.proposalText}</p>
                              </div>
                              <button
                                type="button"
                                onClick={() => restoreVersion(version)}
                                className="shrink-0 rounded-full bg-ops-surface-2 px-2.5 py-1 text-[11px] font-medium text-ops-ink ring-1 ring-ops-line hover:text-ops-cobalt"
                              >
                                Restore
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    <label className="block">
                      <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Approach</span>
                      <select
                        value={approach}
                        onChange={(e) => setApproach(e.target.value)}
                        className="mt-1 w-full rounded-xl bg-ops-surface px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                      >
                        {APPROACHES.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
                      </select>
                    </label>
                    <label className="block">
                      <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Edit direction (optional)</span>
                      <input
                        value={instruction}
                        onChange={(e) => setInstruction(e.target.value)}
                        placeholder="e.g. shorter, warmer, more technical"
                        className="mt-1 w-full rounded-xl bg-ops-surface px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                      />
                    </label>
                  </div>
                </>
              ) : (
                <div className="mt-3 space-y-3">
                  {screening.state === 'unknown' ? (
                    <div className="rounded-xl bg-ops-surface px-4 py-3 ring-1 ring-ops-line">
                      <p className="text-[12px] font-medium text-ops-ink">Screening questions not captured</p>
                      <p className="mt-1 text-[12px] leading-relaxed text-ops-graphite">
                        Relay never saw this job&apos;s application form, so it will not invent questions or answers.
                        Paste the exact questions from the real form and it will generate an answer for each one.
                      </p>
                      <textarea
                        value={questionDraft}
                        onChange={(e) => setQuestionDraft(e.target.value)}
                        rows={4}
                        placeholder={'One exact question per line'}
                        aria-label="Exact screening questions from the application form"
                        className="mt-2 w-full resize-y rounded-xl bg-ops-surface-2 px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                      />
                      <button
                        type="button"
                        onClick={() => void recordQuestions()}
                        disabled={savingQuestions || questionDraft.trim().length === 0}
                        className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-ops-ink px-3.5 py-1.5 text-[12px] font-medium text-ops-surface transition-transform active:scale-[0.98] disabled:opacity-60"
                      >
                        <Save className="size-3.5" aria-hidden /> {savingQuestions ? 'Saving…' : 'Record questions'}
                      </button>
                    </div>
                  ) : screening.state === 'known_absent' ? (
                    <div className="rounded-xl bg-ops-surface px-4 py-3 ring-1 ring-ops-line">
                      <p className="flex items-center gap-1.5 text-[12px] font-medium text-ops-success">
                        <Check className="size-3.5" aria-hidden /> No separate screening answers generated.
                      </p>
                      <p className="mt-1 text-[12px] text-ops-graphite">
                        The client&apos;s application form asked no screening questions, so this proposal stands alone.
                      </p>
                    </div>
                  ) : answers.length === 0 ? (
                    <p className="text-[12px] text-ops-graphite">This job has no screening questions.</p>
                  ) : (
                    answers.map((row, index) => (
                      <label key={row.question} className="block">
                        <span className="text-[11px] font-medium text-ops-ink">Q{index + 1}. {row.question}</span>
                        <textarea
                          value={row.answer}
                          onChange={(e) => setAnswers((list) => list.map((item) => (item.question === row.question ? { ...item, answer: e.target.value } : item)))}
                          rows={3}
                          className="mt-1 w-full resize-y rounded-xl bg-ops-surface px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                        />
                      </label>
                    ))
                  )}
                </div>
              )}

              {review ? (
                <div className="mt-4 rounded-xl bg-ops-surface px-4 py-3 ring-1 ring-ops-line">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[12px] font-medium text-ops-ink">Quality review</h3>
                    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-medium ring-1', review.blocking ? 'bg-ops-danger/10 text-ops-danger ring-ops-danger/20' : 'bg-ops-success/10 text-ops-success ring-ops-success/20')}>
                      {review.blocking ? 'Blocked' : 'Passes with notes'}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[12px] text-ops-graphite">{review.summary}</p>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {Object.entries(review.scores).slice(0, 6).map(([key, value]) => (
                      <ScoreBar key={key} label={key.replace(/([A-Z])/g, ' $1').toLowerCase()} value={value} hint="/100" />
                    ))}
                  </div>
                  {review.issues.length > 0 && (
                    <ul className="mt-3 space-y-2 border-t border-ops-line pt-3">
                      {review.issues.map((issue, index) => (
                        <li key={`${issue.code}-${index}`} className="flex items-start gap-2 text-[12px]">
                          <AlertTriangle className={cn('mt-0.5 size-3.5 shrink-0', issue.severity === 'block' ? 'text-ops-danger' : 'text-ops-warning')} aria-hidden />
                          <div>
                            <p className="text-ops-ink">{issue.message}</p>
                            <p className="text-ops-graphite">{issue.action}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </section>

        {/* Right: profile, proof, risks, submission */}
        <aside className="space-y-4 xl:col-span-3">
          <section className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
            <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
              <label className="block">
                <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Applying profile</span>
                <select
                  value={profileId}
                  onChange={(e) => setProfileId(e.target.value)}
                  className="mt-1.5 w-full rounded-xl bg-ops-surface px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                >
                  {props.profileOptions.map((option) => <option key={option.profileId} value={option.profileId}>{option.name}</option>)}
                </select>
              </label>
              {profileVariants.length > 0 && (
                <label className="mt-3 block">
                  <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Profile version used</span>
                  <select
                    value={variantId}
                    onChange={(e) => setVariantId(e.target.value)}
                    className="mt-1.5 w-full rounded-xl bg-ops-surface px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                  >
                    <option value="">Current live profile</option>
                    {profileVariants.map((variant) => (
                      <option key={variant.id} value={variant.id}>{variant.title ?? 'Untitled variant'} · {new Date(variant.createdAt).toLocaleDateString()}</option>
                    ))}
                  </select>
                </label>
              )}
              <div className="mt-3">
                <ScoreBar label="Suitability" value={selectedCandidate?.suitability ?? 0} hint="/100" tone={selectedCandidate && selectedCandidate.suitability >= 70 ? 'success' : selectedCandidate && selectedCandidate.suitability >= 45 ? 'warning' : 'neutral'} />
                <div className="mt-2">
                  <ScoreBar label="Evidence confidence" value={Math.round((selectedCandidate?.confidence ?? 0) * 100)} hint="%" />
                </div>
              </div>
            </div>
          </section>

          <section className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
            <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
              <h2 className="text-[12px] font-medium text-ops-ink">Attribution</h2>
              <p className="mt-1 text-[11px] text-ops-stone">Record who actually applies and who delivers. Never impersonate another freelancer or share an account.</p>
              <label className="mt-3 flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={agencyAuthorized}
                  onChange={(e) => setAgencyAuthorized(e.target.checked)}
                  className="size-4 accent-ops-ink"
                />
                <span className="text-[12px] text-ops-ink">Authorized agency submission</span>
              </label>
              {agencyAuthorized && (
                <label className="mt-2 block">
                  <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Agency name</span>
                  <input
                    value={agencyName}
                    onChange={(e) => setAgencyName(e.target.value)}
                    placeholder="The authorized agency name"
                    className="mt-1 w-full rounded-xl bg-ops-surface px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                  />
                </label>
              )}
              <label className="mt-3 block">
                <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Assigned delivery professional (optional)</span>
                <select
                  value={deliveryProfileId}
                  onChange={(e) => setDeliveryProfileId(e.target.value)}
                  className="mt-1.5 w-full rounded-xl bg-ops-surface px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                >
                  <option value="">The applicant</option>
                  {props.profileOptions.filter((option) => option.profileId !== profileId).map((option) => (
                    <option key={option.profileId} value={option.profileId}>{option.name}</option>
                  ))}
                </select>
              </label>
              <p className="mt-2 text-[11px] text-ops-graphite">Individual experience stays attributed to the person; company capabilities stay labelled as company capabilities.</p>
            </div>
          </section>

          <section className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
            <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
              <h2 className="text-[12px] font-medium text-ops-ink">Submission</h2>
              {props.application?.submittedAt ? (
                <p className="mt-2 text-[12px] text-ops-success">Submitted {new Date(props.application.submittedAt).toLocaleDateString()}.</p>
              ) : (
                <>
                  <p className="mt-2 text-[11px] text-ops-graphite">A saved draft is not a submission. Confirm on Upwork, then record it here.</p>
                  <button
                    type="button"
                    onClick={() => void markApplied()}
                    disabled={busy != null || !text.trim()}
                    className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-ops-ink px-4 py-2 text-[12px] font-medium text-ops-surface transition-transform active:scale-[0.98] disabled:opacity-60"
                  >
                    <Check className="size-3.5" aria-hidden /> Record submission
                  </button>
                </>
              )}
              <Link href={`/upwork/${jobId}`} className="mt-2 inline-flex items-center gap-1 text-[11px] text-ops-cobalt hover:underline">
                Open job workspace <ChevronRight className="size-3" aria-hidden />
              </Link>
            </div>
          </section>
        </aside>
      </div>
    </div>
  )
}
