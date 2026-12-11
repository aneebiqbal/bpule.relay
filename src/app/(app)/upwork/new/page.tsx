'use client'

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Step } from '@/components/wizard-step'
import { readSse } from '@/lib/sse/client'
import { notifyError } from '@/lib/ui/notify'
import { cn } from 'cn'
import { PageHeader } from '@/components/ui/page-header'
import type { UpworkJob } from '@/lib/domain/types'
import { computeUpworkScore } from '@/lib/score/upwork-rubric'
import { logClientViolation } from '@/lib/relay/violation-kinds'
import { shouldSubmitOnPasteEnter, insertPasteNewline } from '@/lib/upwork/keyboard'

interface FormState {
  title: string
  description: string
  budgetMin: string
  budgetMax: string
  hourlyRateMin: string
  hourlyRateMax: string
  proposalCount: string
  /** Verbatim proposal wording, so a source range is never shown as exact. */
  proposalEvidence: string
  proposalRange: [number, number] | null
  connectsCost: string
  requiredSkills: string
  urgencySignal: string
  rawInput: string
  tags: string[]
}

const INITIAL: FormState = {
  title: '',
  description: '',
  budgetMin: '',
  budgetMax: '',
  hourlyRateMin: '',
  hourlyRateMax: '',
  proposalCount: '',
  proposalEvidence: '',
  proposalRange: null,
  connectsCost: '',
  requiredSkills: '',
  urgencySignal: '',
  rawInput: '',
  tags: [],
}

function verdictCall(verdict: UpworkJob['verdict']): string {
  if (verdict === 'apply') return 'Worth the Connects. Draft and apply.'
  if (verdict === 'apply_if_connects') return 'Decent, but only if Connects are not scarce this week.'
  return 'Not worth the spend. Skip it.'
}

type AnalysisState = 'RAW' | 'EXTRACTING' | 'ANALYZED' | 'FAILED'

export default function NewUpworkJobPage() {
  const router = useRouter()
  const [form, setForm] = useState<FormState>(INITIAL)
  const [extracting, setExtracting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rawRef = useRef<HTMLTextAreaElement | null>(null)

  const [extractedJobId, setExtractedJobId] = useState<string | null>(null)
  // RAW input is not ANALYZED input: the score and the apply action are shown
  // only once canonical extraction has completed (QA BUG-007).
  const [analysisState, setAnalysisState] = useState<AnalysisState>('RAW')
  // BUG-62: a state flag flips a render later, so two Enters/clicks in the same
  // tick could both start an extraction. This ref is synchronous.
  const extractInFlightRef = useRef(false)
  // Repeated Enter on unchanged text is one analysis, not one per keypress.
  const lastEnterRawRef = useRef<string | null>(null)
  const lastEnterAtRef = useRef(0)
  const score = useMemo(() => {
    return computeUpworkScore({
      budgetMin: form.budgetMin ? Number(form.budgetMin) : null,
      budgetMax: form.budgetMax ? Number(form.budgetMax) : null,
      hourlyRateMin: form.hourlyRateMin ? Number(form.hourlyRateMin) : null,
      hourlyRateMax: form.hourlyRateMax ? Number(form.hourlyRateMax) : null,
      proposalCount: form.proposalCount ? Number(form.proposalCount) : null,
      requiredSkills: form.requiredSkills.split(/[,;]/).map((s) => s.trim().toLowerCase()).filter(Boolean),
      urgencySignal: form.urgencySignal.trim() || null,
      description: form.description,
      rawInput: form.rawInput,
      title: form.title,
    })
  }, [form])

  // The score is a statement about analyzed job data, so it is only true when
  // extraction produced it — never from the raw paste.
  const analyzedScore = analysisState === 'ANALYZED' && score.hasJob

  // Telemetry guard (Contract 9): a score shown while the source is still RAW.
  useEffect(() => {
    if (analysisState === 'RAW' && score.hasJob) {
      logClientViolation('RAW_STATE_SHOWS_SCORE', `a score of ${score.total} was shown while the source was still RAW`, ['analysisState'], 'upwork_new')
    }
  }, [analysisState, score])

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((f) => ({ ...f, [key]: value }))
  }

  async function extract() {
    // Canonical submission handler (BUG-62): one extraction per commit, no
    // matter how many Enters, submits or clicks arrive together.
    if (extractInFlightRef.current) return
    const raw = form.rawInput.trim()
    if (!raw || raw.length < 24) {
      const message = 'Paste a real job post (at least a few sentences).'
      setError(message)
      notifyError(message, 'Check the paste')
      rawRef.current?.focus()
      return
    }
    extractInFlightRef.current = true
    setExtracting(true)
    setError(null)
    setAnalysisState('EXTRACTING')
    setForm((f) => ({ ...f, tags: [] }))
    try {
      const res = await fetch('/api/upwork/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Relay-Handle-Error': '1' },
        body: JSON.stringify({ rawText: raw }),
      })

      type ExtractEvent =
        | { type: 'status'; message: string }
        | { type: 'done'; jobId?: string; extracted: Partial<Omit<FormState, 'requiredSkills' | 'proposalRange'>> & { tags: string[]; requiredSkills?: string[] | string; proposalRange?: [number, number] | null }; demoMode: boolean }
        | { type: 'error'; message: string }

      // One presenter for server errors: the inline banner. readSse stays
      // silent so a failure never produces both a toast and a banner (BUG-65).
      await readSse<ExtractEvent>(res, {
        silent: true,
        onEvent(event) {
          if (event.type === 'error') {
            setError(event.message)
            setAnalysisState('FAILED')
            return
          }
          if (event.type === 'done') {
            const ex = event.extracted
            if (event.jobId) setExtractedJobId(event.jobId)
            setAnalysisState('ANALYZED')
            setForm((f) => ({
              ...f,
              title: ex.title?.trim() || f.title,
              description: ex.description?.trim() || f.description,
              budgetMin: String(ex.budgetMin ?? f.budgetMin),
              budgetMax: String(ex.budgetMax ?? f.budgetMax),
              hourlyRateMin: String(ex.hourlyRateMin ?? f.hourlyRateMin),
              hourlyRateMax: String(ex.hourlyRateMax ?? f.hourlyRateMax),
              proposalCount: String(ex.proposalCount ?? f.proposalCount),
              proposalEvidence: ex.proposalEvidence?.trim() || f.proposalEvidence,
              proposalRange: ex.proposalRange ?? f.proposalRange,
              connectsCost: String(ex.connectsCost ?? f.connectsCost),
              requiredSkills: Array.isArray(ex.requiredSkills) ? ex.requiredSkills.join(', ') : f.requiredSkills,
              urgencySignal: ex.urgencySignal?.trim() ?? f.urgencySignal,
              tags: ex.tags ?? [],
            }))
          }
        },
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Extraction failed.')
      setAnalysisState('FAILED')
    } finally {
      extractInFlightRef.current = false
      setExtracting(false)
    }
  }

  /**
   * Enter commits the paste exactly like the Extract button. Ctrl/Cmd+Enter (and
   * Shift+Enter) insert a newline so a multi-line job description stays editable
   * (BUG-62).
   */
  function handlePasteKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (shouldSubmitOnPasteEnter(e)) {
      e.preventDefault()
      const raw = form.rawInput.trim()
      const now = Date.now()
      if (raw && raw === lastEnterRawRef.current && now - lastEnterAtRef.current < 5000) return
      lastEnterRawRef.current = raw
      lastEnterAtRef.current = now
      void extract()
      return
    }
    // The hint promises Ctrl/Cmd+Enter for a new line, but Chromium does not
    // insert one natively; do it explicitly so the hint stays true (BUG-62).
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      const el = e.currentTarget
      const start = el.selectionStart ?? form.rawInput.length
      const end = el.selectionEnd ?? form.rawInput.length
      set('rawInput', insertPasteNewline(form.rawInput, start, end))
      requestAnimationFrame(() => el.setSelectionRange(start + 1, start + 1))
    }
  }

  /**
   * Clear source: drop the paste and every field that came from it, back to
   * RAW. It does not claim to reset a saved job — that is a different action
   * on the job detail page (QA BUG-007 reset contract).
   */
  function clearSource() {
    setForm(INITIAL)
    setExtractedJobId(null)
    setError(null)
    setAnalysisState('RAW')
    rawRef.current?.focus()
  }

  async function save() {
    if (!form.title.trim() || !form.description.trim()) {
      const message = 'Title and description are required.'
      setError(message)
      notifyError(message, 'Check the job')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/upwork/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobId: extractedJobId,
          title: form.title.trim(),
          description: form.description.trim(),
          budgetMin: form.budgetMin ? Number(form.budgetMin) : null,
          budgetMax: form.budgetMax ? Number(form.budgetMax) : null,
          hourlyRateMin: form.hourlyRateMin ? Number(form.hourlyRateMin) : null,
          hourlyRateMax: form.hourlyRateMax ? Number(form.hourlyRateMax) : null,
          proposalCount: form.proposalCount ? Math.round(Number(form.proposalCount)) : null,
          connectsCost: form.connectsCost ? Math.round(Number(form.connectsCost)) : null,
          requiredSkills: form.requiredSkills.split(/[,;]/).map((s) => s.trim()).filter(Boolean),
          urgencySignal: form.urgencySignal.trim() || null,
          rawInput: form.rawInput.trim() || null,
          tags: form.tags,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Failed to save job.')
      router.push(`/upwork/${data.job.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save job.')
    } finally {
      setSaving(false)
    }
  }

  const connectsPreview = form.connectsCost ? Number(form.connectsCost) : null
  const proposalsPreview = form.proposalCount ? Number(form.proposalCount) : null
  // A source range ("Proposals: 10-15") is shown verbatim; the parsed midpoint
  // is labelled an estimate, never presented as an observed exact count
  // (QA BUG-11-02).
  const proposalLabel = form.proposalEvidence
    || (proposalsPreview !== null ? `~${proposalsPreview} estimated` : null)

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <PageHeader
        eyebrow="Sales / Upwork"
        title="Extract a job"
        description="Qualify job posts before spending Connects. Relay extracts budget and urgency, scores the job with rubric math, and keeps the apply decision explicit."
        meta={
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="text-[12px] text-graphite">
              Current score: <span className="font-medium text-ink">{analyzedScore ? `${score.total}/10` : 'Paste a job'}</span>
            </span>
            <span className="text-[12px] text-graphite">
              Connects cost: <span className="font-medium text-ink">{connectsPreview !== null ? String(connectsPreview) : 'Not stated'}</span>
            </span>
            <span className="text-[12px] text-graphite">
              Observed proposals: <span className="font-medium text-ink">{proposalLabel ?? 'Unknown'}</span>
            </span>
          </div>
        }
        action={
          <Link
            href="/upwork"
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bone-raised px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-bone"
          >
            Back to Upwork
          </Link>
        }
      />

      {error ? (
        <div role="alert" className="rounded-xl border border-status-danger/30 bg-status-danger/10 px-4 py-3 text-[13px] text-status-danger">
          {error}
        </div>
      ) : null}

      <div className="space-y-5">
      <Step n={1} title="Paste the job post" hint="Title, description, budget, and any skills listed.">
        {/* BUG-62: one canonical submit path. Enter in the paste commits it;
            Ctrl/Cmd+Enter and Shift+Enter keep the newline for multi-line posts. */}
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void extract()
          }}
          aria-label="Extract an Upwork job"
        >
          <Textarea
            ref={rawRef}
            value={form.rawInput}
            onChange={(e) => set('rawInput', e.target.value)}
            onKeyDown={handlePasteKeyDown}
            placeholder="Paste the full Upwork job post..."
            rows={8}
            aria-busy={extracting}
            className="max-h-[28rem] overflow-y-auto font-mono text-[13px]"
          />
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-stone">Enter to extract · Ctrl / Cmd + Enter for a new line</span>
          <div className="flex items-center gap-2">
            {analysisState === 'ANALYZED' ? (
              <Button variant="ghost" size="sm" onClick={clearSource}>
                Clear source
              </Button>
            ) : null}
            <Button type="submit" variant="orange" size="lg" loading={extracting} aria-busy={extracting}>
              {extracting ? 'Extracting' : 'Extract'}
            </Button>
          </div>
        </div>
        </form>
      </Step>

      <Step n={2} title="Check the fields" hint="Fix anything the extractor got wrong.">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="title">Job title</Label>
            <Input id="title" value={form.title} onChange={(e) => set('title', e.target.value)} />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="description">Description summary</Label>
            <Textarea id="description" value={form.description} onChange={(e) => set('description', e.target.value)} rows={3} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="budgetMin">Fixed budget min (USD)</Label>
            <Input id="budgetMin" type="number" value={form.budgetMin} onChange={(e) => set('budgetMin', e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="budgetMax">Fixed budget max (USD)</Label>
            <Input id="budgetMax" type="number" value={form.budgetMax} onChange={(e) => set('budgetMax', e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="hourlyMin">Hourly rate min (USD)</Label>
            <Input id="hourlyMin" type="number" value={form.hourlyRateMin} onChange={(e) => set('hourlyRateMin', e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="hourlyMax">Hourly rate max (USD)</Label>
            <Input id="hourlyMax" type="number" value={form.hourlyRateMax} onChange={(e) => set('hourlyRateMax', e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="proposals">Existing proposals</Label>
            <Input id="proposals" type="number" value={form.proposalCount} onChange={(e) => set('proposalCount', e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="connects">Estimated Connects cost</Label>
            <Input id="connects" type="number" value={form.connectsCost} onChange={(e) => set('connectsCost', e.target.value)} />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="skills">Required skills (comma separated)</Label>
            <Input id="skills" value={form.requiredSkills} onChange={(e) => set('requiredSkills', e.target.value)} />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="urgency">Urgency / takeover signal</Label>
            <Input id="urgency" value={form.urgencySignal} onChange={(e) => set('urgencySignal', e.target.value)} placeholder='e.g. "previous developer left"' />
          </div>
        </div>
      </Step>

      <Step n={3} title="Score and save" hint="Pure arithmetic, never a model call." last>
        {analyzedScore ? (
        <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-baseline gap-3">
              <span className="font-mono text-4xl font-medium text-ink">{score.total}</span>
              <span className="text-sm text-stone">/ 10</span>
            </div>
            <p className="mt-1 text-sm font-medium text-ink">{score.verdict.replace(/_/g, ' ')}</p>
            <p className="mt-0.5 text-xs text-stone">Canonical {score.canonical.score}/100 · {score.canonical.qualification.replace(/_/g, ' ').toLowerCase()}</p>
            {score.canonical.reasons.length > 0 && (
              <ul className="mt-2 space-y-0.5 text-xs text-ink">{score.canonical.reasons.slice(0, 3).map((r) => <li key={r}>+ {r}</li>)}</ul>
            )}
            {score.canonical.watchOut.length > 0 && (
              <ul className="mt-1 space-y-0.5 text-xs text-status-warning">{score.canonical.watchOut.slice(0, 3).map((r) => <li key={r}>! {r}</li>)}</ul>
            )}
            <p className="mt-0.5 max-w-xs text-sm leading-relaxed text-ink">{verdictCall(score.verdict)}</p>
            {score.total >= 3 && score.total < 6 ? (
              <p className="mt-1 text-xs text-status-warning">
                Only apply if you are not low on Connects this week.
              </p>
            ) : null}
          </div>
          <ul className="w-full space-y-2 sm:max-w-sm">
            {score.breakdown.map((item) => {
              const frac = item.max > 0 ? item.points / item.max : 0
              return (
                <li key={item.category + item.label} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="text-stone">{item.label}</span>
                    <span className="font-mono text-xs text-ink">{item.points}/{item.max}</span>
                  </div>
                  <div className="h-1 overflow-hidden rounded-full bg-bone">
                    <div
                      className={cn(
                        'h-full rounded-full',
                        frac >= 1 ? 'bg-status-success' : frac > 0 ? 'bg-orange' : 'bg-line',
                      )}
                      style={{ width: `${Math.max(frac * 100, frac > 0 ? 8 : 0)}%` }}
                    />
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
        ) : (
          <p className="text-[13px] text-graphite">
            {analysisState === 'EXTRACTING'
              ? 'Reading the job post…'
              : analysisState === 'FAILED'
                ? 'Extraction failed. Fix the paste and try again.'
                : 'Paste an Upwork job and extract it to analyze.'}
          </p>
        )}

        <div className="mt-6 flex items-center justify-end border-t border-line pt-5">
          <Button
            variant="orange"
            size="lg"
            onClick={() => void save()}
            disabled={saving || extracting || !form.title.trim()}
            loading={saving}
          >
            {saving ? 'Saving' : 'Save job'}
          </Button>
        </div>
      </Step>
      </div>
    </div>
  )
}
