'use client'

import { useState, type FormEvent } from 'react'
import Link from 'next/link'
import { ArrowRight, CheckCircle2, AlertTriangle, Copy, Upload } from 'lucide-react'
import { cn } from 'cn'
import { FreshnessBadge, CandidateRow } from '@/components/upwork-os/display'

interface CaptureResponse {
  jobId: string
  duplicate: boolean
  identity: { key: string; verified: boolean; upworkJobId: string | null }
  extracted: Record<string, unknown>
  score: { canonical: number | null; verdict: string | null } | null
  freshness: { state: string; reason: string; ageMinutes: number | null } | null
  matches: { candidates: Array<{ profileId: string; name: string; suitability: number; attractiveness: number; confidence: number; recommendation: string; eligible: boolean; reasons: string[]; missing: string[]; keywordOnly: boolean }>; bestProfileId: string | null; bestReason: string | null; comparisonReady: boolean } | null
  degraded: boolean
}

export default function CaptureJobPage() {
  const [rawText, setRawText] = useState('')
  const [url, setUrl] = useState('')
  const [context, setContext] = useState('')
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadNote, setUploadNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<CaptureResponse | null>(null)
  // The score is a statement about extracted job data, so it is gated on the
  // extraction lifecycle: RAW paste never shows a score (BUG-007).
  const [analysisState, setAnalysisState] = useState<'RAW' | 'EXTRACTING' | 'ANALYZED' | 'FAILED'>('RAW')

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (loading) return
    if (rawText.trim().length < 50) {
      setError('Paste a real job post (at least a few sentences).')
      return
    }
    setLoading(true)
    setError(null)
    setResult(null)
    setAnalysisState('EXTRACTING')
    try {
      const res = await fetch('/api/upwork-os/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText, url: url.trim() || undefined, clientContext: context.trim() || undefined }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Capture failed.')
      setResult(data as CaptureResponse)
      setAnalysisState('ANALYZED')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Capture failed.')
      setAnalysisState('FAILED')
    } finally {
      setLoading(false)
    }
  }

  async function handleFile(file: File) {
    if (uploading) return
    setUploading(true)
    setUploadNote(null)
    setError(null)
    try {
      const form = new FormData()
      form.append('file', file)
      const res = await fetch('/api/upwork-os/extract-upload', { method: 'POST', body: form })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Could not read that file.')
      if (data.text?.trim()) {
        const marker = `\n\n[Uploaded document: ${data.filename}]\n`
        setRawText((current) => `${current}${marker}${data.text}`.trimStart())
        setUploadNote(`Extracted ${data.text.trim().split(/\s+/).length} words from ${data.filename}.`)
      } else {
        setUploadNote(`${data.filename} received. ${data.warning ?? 'No readable text — transcribe the screenshot into the job post.'}`)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read that file.')
    } finally {
      setUploading(false)
    }
  }

  const extracted = result?.extracted ?? null

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-ops-stone">Sales / Upwork / Capture</p>
          <h1 className="mt-1.5 text-[26px] font-medium tracking-[-0.02em] text-ops-ink">Capture an opportunity</h1>
          <p className="mt-1 text-[13px] text-ops-graphite">
            Paste the job post or provide the URL. Relay extracts every available fact, deduplicates by canonical identity and evaluates it against every eligible profile.
          </p>
        </div>
        <Link href="/upwork" className="inline-flex items-center gap-1.5 rounded-full bg-ops-surface px-3.5 py-2 text-[13px] font-medium text-ops-ink ring-1 ring-ops-line hover:bg-ops-surface-2">
          Back to Upwork
        </Link>
      </header>

      {error ? (
        <div role="alert" className="flex items-center gap-2 rounded-xl bg-ops-danger/5 px-4 py-3 text-[13px] text-ops-danger ring-1 ring-ops-danger/20">
          <AlertTriangle className="size-4" aria-hidden /> {error}
        </div>
      ) : null}

      <form onSubmit={submit} className="space-y-4">
        <div className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
          <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
            <label htmlFor="rawText" className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Job post</label>
            <textarea
              id="rawText"
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              rows={10}
              placeholder="Paste the full Upwork job post — title, description, budget, skills, screening questions and the client section."
              className="mt-2 w-full resize-y rounded-xl bg-ops-surface px-3.5 py-3 font-mono text-[12px] leading-relaxed text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
            />
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-ops-surface px-3.5 py-2 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line hover:bg-ops-surface-2">
                <Upload className="size-3.5" aria-hidden /> {uploading ? 'Reading…' : 'Upload job document'}
                <input
                  type="file"
                  accept=".pdf,.docx,.doc,.txt,.md,.csv,image/png,image/jpeg,image/webp,image/gif"
                  className="sr-only"
                  disabled={uploading}
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) void handleFile(file)
                    e.target.value = ''
                  }}
                />
              </label>
              <span className="text-[11px] text-ops-stone">PDF, DOCX, text or a screenshot. Uploaded text is untrusted and parsed for content only.</span>
            </div>
            {uploadNote ? <p role="status" className="mt-2 text-[12px] text-ops-cobalt">{uploadNote}</p> : null}

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="url" className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Job URL (optional)</label>
                <input
                  id="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://www.upwork.com/jobs/~01…"
                  className="mt-1.5 w-full rounded-xl bg-ops-surface px-3.5 py-2.5 text-[13px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                />
              </div>
              <div>
                <label htmlFor="context" className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Client context (optional)</label>
                <input
                  id="context"
                  value={context}
                  onChange={(e) => setContext(e.target.value)}
                  placeholder="Anything you already know about the client"
                  className="mt-1.5 w-full rounded-xl bg-ops-surface px-3.5 py-2.5 text-[13px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <p className="text-[11px] text-ops-stone">Capture is versioned. A re-capture never overwrites earlier evidence.</p>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-full bg-ops-ink px-5 py-2.5 text-[13px] font-medium text-ops-surface transition-transform active:scale-[0.98] disabled:opacity-60"
          >
            {loading ? 'Capturing…' : 'Capture and evaluate'}
            <ArrowRight className="size-4" aria-hidden />
          </button>
        </div>
      </form>

      {analysisState === 'ANALYZED' && result ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {result.duplicate ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-ops-cobalt/10 px-3 py-1 text-[12px] font-medium text-ops-cobalt ring-1 ring-ops-cobalt/20">
                <CheckCircle2 className="size-3.5" aria-hidden /> Duplicate capture — linked to the existing job
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-ops-success/10 px-3 py-1 text-[12px] font-medium text-ops-success ring-1 ring-ops-success/20">
                <CheckCircle2 className="size-3.5" aria-hidden /> New job captured
              </span>
            )}
            {result.freshness ? <FreshnessBadge freshness={result.freshness} /> : null}
            {result.identity?.verified ? (
              <span className="rounded-full bg-ops-surface px-2.5 py-1 text-[11px] text-ops-graphite ring-1 ring-ops-line">Verified Upwork id</span>
            ) : (
              <span className="rounded-full bg-ops-surface px-2.5 py-1 text-[11px] text-ops-stone ring-1 ring-ops-line">Content identity (no verified id)</span>
            )}
            {result.degraded ? (
              <span className="rounded-full bg-ops-warning/10 px-2.5 py-1 text-[11px] font-medium text-ops-warning ring-1 ring-ops-warning/20">Deterministic fallback</span>
            ) : null}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
              <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
                <h2 className="text-[13px] font-medium text-ops-ink">Extracted evidence</h2>
                <dl className="mt-3 space-y-2 text-[12px]">
                  <Fact label="Title" value={typeof extracted?.title === 'string' ? extracted.title : '—'} />
                  <Fact label="Budget" value={money(extracted)} />
                  <Fact label="Experience" value={typeof extracted?.experienceLevel === 'string' ? extracted.experienceLevel : 'Unknown'} />
                  <Fact label="Posted" value={typeof extracted?.postedAt === 'string' ? new Date(extracted.postedAt).toLocaleString() : 'Not stated'} />
                  <Fact label="Payment verified" value={extracted?.paymentVerified === true ? 'Yes' : extracted?.paymentVerified === false ? 'No' : 'Unknown'} />
                  <Fact label="Client spend" value={typeof extracted?.clientSpend === 'number' ? `$${extracted.clientSpend.toLocaleString()}` : 'Unknown'} />
                  <Fact label="Connects" value={typeof extracted?.connectsCost === 'number' ? String(extracted.connectsCost) : 'Not stated'} />
                  <Fact label="Proposals" value={typeof extracted?.proposalCount === 'number' ? String(extracted.proposalCount) : 'Unknown'} />
                </dl>
                {Array.isArray(extracted?.screeningQuestions) && extracted.screeningQuestions.length > 0 && (
                  <div className="mt-3 border-t border-ops-line pt-3">
                    <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Screening questions</p>
                    <ul className="mt-2 space-y-1 text-[12px] text-ops-graphite">
                      {(extracted.screeningQuestions as string[]).map((q) => <li key={q}>· {q}</li>)}
                    </ul>
                  </div>
                )}
                {Array.isArray(extracted?.suspicious) && extracted.suspicious.length > 0 && (
                  <div className="mt-3 rounded-xl bg-ops-danger/5 px-3 py-2 text-[12px] text-ops-danger ring-1 ring-ops-danger/20">
                    {extracted.suspicious.join(' · ')}
                  </div>
                )}
              </div>
            </div>

            <div className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
              <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
                <div className="flex items-baseline justify-between">
                  <h2 className="text-[13px] font-medium text-ops-ink">Organization-wide match</h2>
                  {result.matches ? (
                    <span className="text-[11px] text-ops-stone">{result.matches.comparisonReady ? 'comparison ready' : 'incomplete comparison'}</span>
                  ) : null}
                </div>
                {result.matches?.bestReason ? <p className="mt-1 text-[12px] text-ops-graphite">{result.matches.bestReason}</p> : null}
                <ul className="mt-3 space-y-2">
                  {(result.matches?.candidates ?? []).slice(0, 6).map((candidate, index) => (
                    <CandidateRow key={candidate.profileId} candidate={candidate} rank={index + 1} />
                  ))}
                </ul>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => { navigator.clipboard?.writeText(typeof extracted?.description === 'string' ? extracted.description : '').catch(() => {}) }}
              className="inline-flex items-center gap-1.5 rounded-full bg-ops-surface px-4 py-2 text-[13px] font-medium text-ops-ink ring-1 ring-ops-line hover:bg-ops-surface-2"
            >
              <Copy className="size-4" aria-hidden /> Copy description
            </button>
            <Link
              href={`/upwork/${result.jobId}`}
              className={cn('inline-flex items-center gap-2 rounded-full bg-ops-ink px-5 py-2 text-[13px] font-medium text-ops-surface transition-transform active:scale-[0.98]')}
            >
              Open opportunity <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-ops-stone">{label}</dt>
      <dd className="text-right text-ops-ink">{value}</dd>
    </div>
  )
}

function money(extracted: Record<string, unknown> | null): string {
  if (!extracted) return '—'
  const hourlyMin = extracted.hourlyRateMin
  const hourlyMax = extracted.hourlyRateMax
  if (typeof hourlyMin === 'number' || typeof hourlyMax === 'number') {
    return `$${hourlyMin ?? '?'}–$${hourlyMax ?? '?'}/hr`
  }
  if (typeof extracted.budget === 'number') return `$${extracted.budget.toLocaleString()} fixed`
  return 'Not stated'
}
