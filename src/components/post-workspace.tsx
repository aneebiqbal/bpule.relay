'use client'

import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { Download, History, Image as ImageIcon, RefreshCw, ShieldCheck, TrendingUp } from 'lucide-react'
import { evaluatePostQuality } from '@/lib/content/intelligence/v2/post-quality'
import { DraftReviewPanel } from '@/components/collaboration/DraftReviewPanel'
import {
  buildRegenerateRequest,
  draftBufferStorageKey,
  normalizeDraftWorkspacePlatform,
} from '@/lib/content/draft-workspace'
import { generateVisualConcept } from '@/lib/writing/visual'

interface DraftData {
  id: string
  personaId: string
  caption: string
  platform: string
  status: string
  hookScore: number
  selfCheckPassed: boolean
  sourceMaterial: string
  updatedAt?: string
  imageUrl?: string | null
}

interface DraftRevision {
  id: string
  caption: string
  createdAt: string
}

interface VisualData {
  idea: string
  imagePrompt: string
}

type FlowStageStatus = 'complete' | 'active' | 'pending' | 'attention'

/** Exactly the metric keys PATCH /api/content/history/[id] validates. */
const OUTCOME_METRICS = [
  { key: 'likes', label: 'Likes' },
  { key: 'reach', label: 'Reach' },
  { key: 'comments', label: 'Comments' },
  { key: 'reposts', label: 'Reposts' },
  { key: 'saves', label: 'Saves' },
  { key: 'profileVisits', label: 'Profile visits' },
  { key: 'followerDelta', label: 'Follower delta' },
] as const

type OutcomeMetricKey = (typeof OUTCOME_METRICS)[number]['key']

export function PostWorkspace({
  initialDraft,
  initialVisual,
  viewerRepId,
  outcomeHistoryId,
}: {
  initialDraft?: DraftData
  initialVisual?: VisualData | null
  /** Signed-in rep, so the review panel can separate owner and reviewer actions. */
  viewerRepId?: string
  /** Posted-history row this draft maps to; null disables outcome recording. */
  outcomeHistoryId?: string | null
} = {}) {
  const params = useParams()
  const router = useRouter()
  // The "new draft" route creates the row server-side but has no [id] param;
  // without the initialDraft fallback every autosave would target
  // /api/content/drafts/undefined.
  const draftId = (params.id as string) || initialDraft?.id || ''

  const [draft, setDraft] = useState<DraftData | null>(initialDraft ?? null)
  const [caption, setCaption] = useState(initialDraft?.caption ?? '')
  const [visual, setVisual] = useState<VisualData | null>(() => {
    if (initialVisual) return initialVisual
    if (initialDraft) {
      return buildVisualData(initialDraft.caption, initialDraft.sourceMaterial, initialDraft.platform)
    }
    return null
  })
  const [visualForCaption, setVisualForCaption] = useState(() => normalizeCaptionForVisual(initialDraft?.caption ?? ''))
  const [loading, setLoading] = useState(!initialDraft)
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [posting, setPosting] = useState(false)
  const [regenerating, setRegenerating] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle')
  const [copyBundleState, setCopyBundleState] = useState<'idle' | 'copied' | 'error'>('idle')
  const [copyPromptState, setCopyPromptState] = useState<'idle' | 'copied' | 'error'>('idle')
  const [showImagePrompt, setShowImagePrompt] = useState(true)
  const [visualError, setVisualError] = useState('')
  const [showFeedback, setShowFeedback] = useState(false)
  const [feedbackSent, setFeedbackSent] = useState(false)
  const [feedbackReason, setFeedbackReason] = useState('')
  const [imageUrl, setImageUrl] = useState<string | null>(initialDraft?.imageUrl ?? null)
  const [imageBusy, setImageBusy] = useState(false)
  const [imageError, setImageError] = useState('')
  const [conflict, setConflict] = useState('')
  const [savedAt, setSavedAt] = useState<string | undefined>(initialDraft?.updatedAt)
  const [revisions, setRevisions] = useState<DraftRevision[]>([])
  const [showRevisions, setShowRevisions] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [ledToRealOutcome, setLedToRealOutcome] = useState<'yes' | 'no' | ''>('')
  const [outcomeMetrics, setOutcomeMetrics] = useState<Partial<Record<OutcomeMetricKey, string>>>({})
  const [outcomeSaving, setOutcomeSaving] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [outcomeError, setOutcomeError] = useState('')

  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveInFlightRef = useRef(false)
  const pendingSaveCaptionRef = useRef<string | null>(null)
  const lastSavedCaptionRef = useRef(initialDraft?.caption ?? '')
  const lastKnownUpdatedAtRef = useRef<string | undefined>(initialDraft?.updatedAt)

  const storageKey = draftBufferStorageKey(draftId)
  const actionsLocked = posting || Boolean(regenerating)

  const processPendingSave = useCallback(async (force = false) => {
    if (saveInFlightRef.current) return
    const nextCaption = pendingSaveCaptionRef.current
    if (nextCaption === null) return
    if (nextCaption === lastSavedCaptionRef.current) {
      pendingSaveCaptionRef.current = null
      setSaving('saved')
      return
    }

    pendingSaveCaptionRef.current = null
    saveInFlightRef.current = true
    setSaving('saving')
    let saved = false

    try {
      const res = await fetch(`/api/content/drafts/${draftId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          caption: nextCaption,
          // Omit on an explicit "keep my version" so the user can resolve a
          // conflict deliberately instead of being blocked forever.
          ...(force ? {} : { expectedUpdatedAt: lastKnownUpdatedAtRef.current }),
        }),
      })
      const data = await res.json().catch(() => null)
      if (res.status === 409) {
        setConflict(data?.message || 'This draft changed in another session.')
        setSaving('error')
        return
      }
      if (!res.ok) throw new Error(data?.error || 'Save failed')
      lastSavedCaptionRef.current = nextCaption
      if (data?.draft?.updatedAt) {
        lastKnownUpdatedAtRef.current = data.draft.updatedAt
        setSavedAt(data.draft.updatedAt)
      }
      setSaving('saved')
      setConflict('')
      saved = true
    } catch {
      pendingSaveCaptionRef.current = nextCaption
      setSaving('error')
    } finally {
      saveInFlightRef.current = false
      // An edit can land while a save is in flight; without this the pending
      // caption would sit unsaved until the next keystroke. Only chain after a
      // SUCCESS — chaining after a failure would retry forever.
      if (
        saved &&
        pendingSaveCaptionRef.current !== null &&
        pendingSaveCaptionRef.current !== lastSavedCaptionRef.current
      ) {
        void processPendingSave()
      }
    }
  }, [draftId])

  const autosave = useCallback((newCaption: string, immediate = false) => {
    pendingSaveCaptionRef.current = newCaption
    if (newCaption === lastSavedCaptionRef.current) {
      setSaving('saved')
      return
    }
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)
    if (immediate) {
      void processPendingSave()
      return
    }
    setSaving('saving')
    saveTimeoutRef.current = setTimeout(() => {
      void processPendingSave()
    }, 800)
  }, [processPendingSave])

  useEffect(() => {
    if (initialDraft) {
      lastSavedCaptionRef.current = initialDraft.caption
      lastKnownUpdatedAtRef.current = initialDraft.updatedAt
      setSavedAt(initialDraft.updatedAt)
      return
    }
    fetch(`/api/content/drafts/${draftId}`)
      .then((r) => r.json())
      .then((data) => {
        if (data.draft) {
          const nextDraft = data.draft as DraftData
          setDraft(nextDraft)
          setCaption(nextDraft.caption)
          lastSavedCaptionRef.current = nextDraft.caption
          lastKnownUpdatedAtRef.current = nextDraft.updatedAt
          setSavedAt(nextDraft.updatedAt)
          setImageUrl(nextDraft.imageUrl ?? null)

          const visualFromApi = isVisualData(data.visual) ? data.visual : null
          if (typeof data.visualError === 'string' && data.visualError.trim().length > 0) {
            setVisualError(data.visualError)
          }
          try {
            const nextVisual = visualFromApi ?? buildVisualData(nextDraft.caption, nextDraft.sourceMaterial, nextDraft.platform)
            setVisual(nextVisual)
            setVisualForCaption(normalizeCaptionForVisual(nextDraft.caption))
          } catch {
            setVisual(null)
            setVisualError('Visual generation failed. Retry "Refresh from post" to regenerate the package.')
          }
        } else {
          setError('Draft not found')
        }
      })
      .catch(() => setError('Failed to load draft'))
      .finally(() => setLoading(false))
  }, [draftId, initialDraft])

  useEffect(() => {
    if (!draft) return
    try {
      const buffered = localStorage.getItem(storageKey)
      if (typeof buffered === 'string' && buffered !== draft.caption) {
        setCaption(buffered)
        autosave(buffered, true)
      }
    } catch {
      // Ignore local storage failures.
    }
  }, [autosave, draft, storageKey])

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, caption)
    } catch {
      // Ignore local storage failures.
    }
  }, [caption, storageKey])

  // Flush the debounced edit whenever the editor goes away. Without this the
  // 800ms debounce is cancelled on unmount and the rep's last keystroke is lost.
  useEffect(() => {
    const flush = () => {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)
      const pending = pendingSaveCaptionRef.current
      if (pending !== null && pending !== lastSavedCaptionRef.current) {
        void processPendingSave()
      }
    }
    const onVisibilityHidden = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibilityHidden)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibilityHidden)
      flush()
    }
  }, [processPendingSave])

  // Browser-level guard: never silently discard an unsaved edit.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (pendingSaveCaptionRef.current !== null && pendingSaveCaptionRef.current !== lastSavedCaptionRef.current) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  const handleCaptionChange = (newCaption: string) => {
    setCaption(newCaption)
    autosave(newCaption)
  }

  // Actions
  const handleCopy = async () => {
    setCopyState('idle')
    try {
      await navigator.clipboard.writeText(caption)
      setCopyState('copied')
      setTimeout(() => setCopyState('idle'), 1500)
    } catch {
      setCopyState('error')
    }
  }

  const handleCopyPostPackage = async () => {
    if (!visual) return
    setCopyBundleState('idle')
    try {
      const packageText = [`POST`, caption.trim(), '', `VISUAL IDEA`, visual.idea, '', `IMAGE PROMPT`, visual.imagePrompt]
        .join('\n')
      await navigator.clipboard.writeText(packageText)
      setCopyBundleState('copied')
      setTimeout(() => setCopyBundleState('idle'), 1500)
    } catch {
      setCopyBundleState('error')
    }
  }

  const handleCopyImagePrompt = async () => {
    if (visual?.imagePrompt) {
      setCopyPromptState('idle')
      try {
        await navigator.clipboard.writeText(visual.imagePrompt)
        setCopyPromptState('copied')
        setTimeout(() => setCopyPromptState('idle'), 1500)
      } catch {
        setCopyPromptState('error')
      }
    }
  }

  const refreshVisualFromCaption = useCallback((nextCaption: string, platform?: string) => {
    if (!draft) return
    try {
      const nextVisual = buildVisualData(nextCaption, draft.sourceMaterial, platform ?? draft.platform)
      setVisual(nextVisual)
      setVisualForCaption(normalizeCaptionForVisual(nextCaption))
      setVisualError('')
      setShowImagePrompt(true)
    } catch {
      setVisualError('Could not generate visual package from this post. Try again.')
    }
  }, [draft])

  const handlePosting = async () => {
    if (!draft || actionsLocked) return
    setPosting(true)
    setError('')
    try {
      const res = await fetch(`/api/content/drafts/${draftId}/post`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ caption }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || `Failed to mark as posted (${res.status})`)
      }
      if (data?.success) {
        try {
          localStorage.removeItem(storageKey)
        } catch {
          // Ignore local storage failures.
        }
        router.push(`/content?persona=${draft.personaId}&posted=${draftId}`)
      } else {
        setError(data?.error || 'Failed to mark as posted')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark as posted')
    }
    setPosting(false)
  }

  // Records the outcome against the EXISTING history route; no second writer.
  const submitOutcome = async () => {
    if (!outcomeHistoryId || outcomeSaving === 'saving') return
    setOutcomeSaving('saving')
    setOutcomeError('')
    const metrics: Record<string, number> = {}
    for (const { key, label } of OUTCOME_METRICS) {
      const raw = (outcomeMetrics[key] ?? '').trim()
      if (raw === '') continue
      const value = Number(raw)
      if (!Number.isFinite(value) || value < 0) {
        setOutcomeError(`${label} must be a non-negative number.`)
        setOutcomeSaving('error')
        return
      }
      metrics[key] = Math.round(value)
    }
    try {
      const res = await fetch(`/api/content/history/${outcomeHistoryId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...metrics,
          ...(ledToRealOutcome === 'yes'
            ? { ledToRealOutcome: true }
            : ledToRealOutcome === 'no'
              ? { ledToRealOutcome: false }
              : {}),
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || 'Could not record the outcome')
      setOutcomeSaving('saved')
    } catch (err) {
      setOutcomeError(err instanceof Error ? err.message : 'Could not record the outcome')
      setOutcomeSaving('error')
    }
  }

  const submitFeedback = async (reason: string) => {
    setFeedbackReason(reason)
    if (!draft || actionsLocked) return
    try {
      const res = await fetch(`/api/content/drafts/${draftId}/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason, reaction: 'not_for_me' }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(data?.error || `Failed to save feedback (${res.status})`)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save feedback')
      return
    }
    setFeedbackSent(true)
    setShowFeedback(false)
  }

  const handleRegenerate = async (variant: string) => {
    if (!draft || actionsLocked) return
    let regenerateRequest: { angle: string; platform: 'linkedin' | 'x' }
    try {
      regenerateRequest = buildRegenerateRequest(variant, draft.platform)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Regeneration failed')
      return
    }

    setRegenerating(variant)
    setError('')
    try {
      const res = await fetch('/api/content/generate-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personaId: draft.personaId,
          idea: {
            // A draft can have no source note (e.g. an older import). Fall back
            // to the current caption so regeneration still has an anchor.
            title: variant === 'hook'
              ? `Different hook for: ${draft.sourceMaterial.trim() || caption.trim()}`
              : (draft.sourceMaterial.trim() || caption.trim()),
            angle: regenerateRequest.angle,
            territory: 'authority',
            sourceKind: 'idea',
          },
          platform: regenerateRequest.platform,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || `Regeneration failed (${res.status})`)
      }
      if (data?.draftId) {
        try {
          localStorage.removeItem(storageKey)
        } catch {
          // Ignore local storage failures.
        }
        router.push(`/studio/drafts/${data.draftId}`)
      } else if (data?.caption) {
        setCaption(data.caption)
        setDraft((prev) => prev ? { ...prev, platform: regenerateRequest.platform, caption: data.caption } : prev)
        autosave(data.caption, true)
        refreshVisualFromCaption(data.caption, regenerateRequest.platform)
      } else {
        setError(data?.error || 'Regeneration failed')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Regeneration failed')
    }
    setRegenerating(null)
  }

  const persistImageUrl = async (nextUrl: string | null) => {
    try {
      const res = await fetch(`/api/content/drafts/${draftId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrl: nextUrl }),
      })
      const data = await res.json().catch(() => null)
      if (data?.draft?.updatedAt) {
        lastKnownUpdatedAtRef.current = data.draft.updatedAt
        setSavedAt(data.draft.updatedAt)
      }
    } catch {
      // The image is already shown; a failed persist only means it will not
      // survive a reload. The next generate will store it.
    }
  }

  const handleGenerateImage = async () => {
    if (!draft || !visual?.imagePrompt || imageBusy) return
    setImageBusy(true)
    setImageError('')
    try {
      const res = await fetch('/api/content/intelligence/v2/daily-brief/image', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // A fresh key per deliberate attempt: a retry reusing a key is refused
          // as a duplicate (no double charge), while an explicit regenerate is
          // allowed to reserve a new image.
          'Idempotency-Key': `${draft.id}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        },
        body: JSON.stringify({ prompt: visual.imagePrompt, draftId: draft.id }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || 'Image generation failed')
      setImageUrl(data.url)
      void persistImageUrl(data.url)
    } catch (err) {
      setImageError(err instanceof Error ? err.message : 'Image generation failed')
    } finally {
      setImageBusy(false)
    }
  }

  const handleDownloadImage = async () => {
    if (!imageUrl) return
    if (imageUrl.startsWith('data:')) {
      const a = document.createElement('a')
      a.href = imageUrl
      a.download = `relay-studio-${draftId}.png`
      a.click()
      return
    }
    window.open(imageUrl, '_blank', 'noopener')
  }

  const loadRevisions = async () => {
    if (!draft) return
    try {
      const res = await fetch(`/api/content/drafts/${draftId}/revisions`)
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || 'Could not load revisions')
      setRevisions(data.revisions ?? [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load revisions')
    }
  }

  const toggleRevisions = async () => {
    const next = !showRevisions
    setShowRevisions(next)
    if (next && revisions.length === 0) void loadRevisions()
  }

  const handleRestoreRevision = async (revisionId: string) => {
    if (!draft || restoring) return
    setRestoring(true)
    setError('')
    try {
      const res = await fetch(`/api/content/drafts/${draftId}/revisions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revisionId }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || 'Restore failed')
      const restored = data.draft
      // The browser buffer is a convenience for crash recovery, but it must not
      // clobber an explicit restore: drop it so the restored state survives.
      try {
        if (restored.caption) localStorage.setItem(storageKey, restored.caption)
        else localStorage.removeItem(storageKey)
      } catch {
        // Ignore local storage failures.
      }
      setCaption(restored.caption)
      setDraft((prev) => (prev ? { ...prev, caption: restored.caption, updatedAt: restored.updatedAt } : prev))
      lastSavedCaptionRef.current = restored.caption
      lastKnownUpdatedAtRef.current = restored.updatedAt
      setSavedAt(restored.updatedAt)
      pendingSaveCaptionRef.current = null
      setSaving('saved')
      setConflict('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed')
    } finally {
      setRestoring(false)
    }
  }

  const handleKeepMyVersion = () => {
    pendingSaveCaptionRef.current = caption
    setConflict('')
    void processPendingSave(true)
  }

  const review = useMemo(() => evaluatePostQuality(caption), [caption])
  const reviewOpen = review.failures.length > 0 || review.warnings.length > 0

  const isVisualStale = Boolean(visual) && normalizeCaptionForVisual(caption) !== visualForCaption

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bone">
        <p className="text-sm text-graphite">Loading your draft...</p>
      </div>
    )
  }

  if (error && !draft) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bone">
        <div className="text-center">
          <p className="text-sm text-status-danger">{error}</p>
          <button onClick={() => router.back()} className="mt-3 text-sm text-underline text-graphite">
            Go back
          </button>
        </div>
      </div>
    )
  }

  if (!draft) return null

  const sourceSummary = draft.sourceMaterial.trim()
  const trimmedCaption = caption.trim()
  const visualIdea = visual?.idea?.trim() ?? ''
  const imagePromptText = visual?.imagePrompt ?? ''
  const finishedPostReady = trimmedCaption.length >= 20
  const hasVisualConcept = visualIdea.length > 0
  const hasImagePrompt = imagePromptText.trim().length > 0

  const flowStages: Array<{
    id: string
    label: string
    title: string
    detail: string
    status: FlowStageStatus
  }> = [
    {
      id: 'write_this',
      label: '01',
      title: 'Write this',
      detail: sourceSummary.length > 0
        ? clipText(sourceSummary, 120)
        : 'Source note missing. Add context before drafting.',
      status: sourceSummary.length > 0 ? 'complete' : 'pending',
    },
    {
      id: 'finished_post',
      label: '02',
      title: 'Finished post',
      detail: finishedPostReady
        ? `Draft ready at ${caption.length} characters.`
        : 'Keep editing until the post is clear and specific.',
      status: finishedPostReady ? 'active' : 'pending',
    },
    {
      id: 'visual_concept',
      label: '03',
      title: 'Visual concept',
      detail: hasVisualConcept
          ? visualError
          ? visualError
          : isVisualStale
            ? 'Post changed. Refresh visual concept to re-sync.'
            : clipText(visualIdea, 120)
        : 'Generate a visual concept from the finished post.',
      status: hasVisualConcept ? (isVisualStale ? 'attention' : 'complete') : 'pending',
    },
    {
      id: 'image_prompt',
      label: '04',
      title: 'Image prompt',
      detail: hasImagePrompt
        ? isVisualStale
          ? 'Prompt is out of sync with your latest post edits.'
          : `Prompt ready (${imagePromptText.length} characters).`
        : 'No image prompt yet. Refresh visual concept to generate one.',
      status: hasImagePrompt ? (isVisualStale ? 'attention' : 'complete') : 'pending',
    },
  ]

  return (
    <div className="min-h-screen bg-bone" data-draft-id={draftId}>
      <div className="mx-auto max-w-6xl px-4 py-6 lg:px-6">
        {/* Header */}
        <header className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <button onClick={() => router.back()} className="text-sm text-graphite hover:text-ink">
              ← Back
            </button>
            <div className="mt-1 flex items-center gap-2">
              <span className="rounded-full bg-ink/10 px-2 py-0.5 text-xs font-medium uppercase">
                {draft.platform}
              </span>
              <SaveStatus
                status={saving}
                savedAt={savedAt}
                onRetry={() => autosave(caption, true)}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => void toggleRevisions()}
              disabled={actionsLocked}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs hover:border-ink"
              aria-expanded={showRevisions}
            >
              <History className="size-3.5" aria-hidden />
              History
            </button>
            <button
              onClick={() => setShowFeedback(true)}
              disabled={actionsLocked}
              className="rounded-lg border border-line px-3 py-1.5 text-xs hover:border-ink"
            >
              Not for me
            </button>
            <button
              onClick={() => handleRegenerate('angle')}
              disabled={actionsLocked}
              className="rounded-lg border border-line px-3 py-1.5 text-xs hover:border-ink"
            >
              {regenerating === 'angle' ? 'Regenerating...' : 'Different angle'}
            </button>
            <button
              onClick={handlePosting}
              disabled={posting || caption.length < 10 || Boolean(regenerating)}
              title="Relay never auto-publishes. Copy the post, publish it yourself, then record it here."
              className="rounded-lg bg-solid px-4 py-1.5 text-xs font-medium text-on-solid hover:bg-solid/90 disabled:opacity-50"
            >
              {posting ? 'Saving...' : 'Mark as posted'}
            </button>
          </div>
        </header>

        {conflict && (
          <div role="alert" className="mb-5 flex flex-wrap items-center gap-3 rounded-lg border border-status-warning/40 bg-status-warning/5 px-4 py-3">
            <p className="flex-1 text-[13px] text-graphite">
              {conflict} Your edit was not overwritten.
            </p>
            <button
              type="button"
              onClick={handleKeepMyVersion}
              className="rounded-lg bg-ink px-3 py-1.5 text-xs font-medium text-bone hover:opacity-90"
            >
              Keep my version
            </button>
            <button
              type="button"
              onClick={() => void loadRevisions()}
              className="rounded-lg border border-line px-3 py-1.5 text-xs text-graphite hover:text-ink"
            >
              Compare saved versions
            </button>
          </div>
        )}

        <section className="mb-5 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
          {flowStages.map((stage) => (
            <FlowStageCard
              key={stage.id}
              label={stage.label}
              title={stage.title}
              detail={stage.detail}
              status={stage.status}
            />
          ))}
        </section>

        {/* Main Layout */}
        <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
          {/* Editor */}
          <div className="space-y-4">
            <section className="rounded-xl border border-cobalt/30 bg-cobalt/[0.03] p-4">
              <p className="text-mono-medium text-[10px] uppercase tracking-[0.14em] text-cobalt-ink">01 / Write this</p>
              <p className="mt-1 text-[13px] leading-relaxed text-ink">{sourceSummary}</p>
              <p className="mt-1.5 text-[11px] text-graphite">
                This source context anchors the draft before visual concept and image prompt are generated.
              </p>
            </section>

            <section className="rounded-xl border border-line bg-bone-raised p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <p className="text-mono-medium text-[10px] uppercase tracking-[0.14em] text-stone">02 / Finished post</p>
                  <p className="text-[12px] text-graphite">Edit freely. Relay autosaves and keeps this draft synced.</p>
                </div>
                <button onClick={() => void handleCopy()} className="rounded border border-line px-2.5 py-1 text-[11px] text-graphite hover:text-ink">
                  {copyState === 'copied' ? 'Copied' : copyState === 'error' ? 'Copy failed' : 'Copy post'}
                </button>
              </div>

            <textarea
              value={caption}
              onChange={(e) => handleCaptionChange(e.target.value)}
              className="min-h-[300px] w-full resize-none rounded-xl border border-line bg-bone-raised p-4 text-base leading-relaxed text-ink focus:border-line focus:outline-none lg:min-h-[400px]"
              placeholder="Your post..."
            />
            <div className="flex items-center justify-between text-xs text-graphite">
              <span>{caption.length} characters</span>
              <div className="flex gap-3">
                <button onClick={() => void handleRegenerate('hook')} disabled={actionsLocked} className="hover:text-ink disabled:opacity-50">
                  {regenerating === 'hook' ? 'Regenerating...' : 'Different hook'}
                </button>
                <button onClick={() => void handleRegenerate('shorter')} disabled={actionsLocked} className="hover:text-ink disabled:opacity-50">
                  {regenerating === 'shorter' ? 'Regenerating...' : 'Shorter'}
                </button>
              </div>
            </div>
            </section>

            {error && <p className="rounded-lg bg-status-danger/5 p-2 text-xs text-status-danger">{error}</p>}

            {/* Editorial review: real checks, no arbitrary score */}
            {caption.trim().length > 0 && (
              <section className="rounded-xl border border-line bg-bone-raised p-4" aria-label="Editorial review">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="inline-flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-graphite">
                    <ShieldCheck className="size-3.5" aria-hidden />
                    Review
                  </h3>
                  <span className="text-[11px] text-stone">{review.wordCount} words</span>
                </div>

                {!reviewOpen ? (
                  <p className="mt-2 text-[12px] text-status-success">
                    No malformed sentences, placeholders, banned phrases or unsupported claims detected.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-1.5">
                    {review.failures.map((failure) => (
                      <li key={failure} className="text-[12px] text-status-danger">
                        {reviewLabel(failure)}
                      </li>
                    ))}
                    {review.warnings.map((warning) => (
                      <li key={warning} className="text-[12px] text-status-warning">
                        {reviewLabel(warning)}
                      </li>
                    ))}
                  </ul>
                )}
                {review.failures.includes('UNVERIFIED_METRIC') && (
                  <p className="mt-2 border-t border-line pt-2 text-[11px] text-graphite">
                    Numbers are only credible when you measured them or cite the source in the same sentence.
                    Add the evidence or remove the claim.
                  </p>
                )}
              </section>
            )}

            {/* Feedback */}
            {showFeedback && !feedbackSent && (
              <div className="rounded-lg border border-line bg-bone-raised p-3">
                <p className="text-xs font-medium text-ink">Why not?</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {['Too generic', 'Not my voice', 'Too basic', 'Wrong angle', "I wouldn't say this"].map((reason) => (
                    <button
                      key={reason}
                      onClick={() => void submitFeedback(reason)}
                      disabled={actionsLocked}
                      className={`rounded-full border px-2.5 py-1 text-xs ${
                        feedbackReason === reason ? 'border-ink bg-solid text-on-solid' : 'border-line hover:border-ink'
                      }`}
                    >
                      {reason}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {feedbackSent && (
              <p className="rounded-lg bg-status-success/5 p-2 text-xs text-status-success">Thanks! Relay will learn from this.</p>
            )}
          </div>

          {/* Side Panel */}
          <div className="space-y-4">
            {/* Visual concept */}
            <div className="rounded-xl border border-line bg-bone-raised p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-xs font-medium uppercase tracking-wider text-graphite">03 / Visual concept</h3>
                  <p className="mt-0.5 text-[11px] text-graphite">Derived from your finished post.</p>
                </div>
                <button
                  onClick={() => refreshVisualFromCaption(caption)}
                  disabled={!draft || caption.trim().length < 20 || actionsLocked}
                  className="text-[10px] font-medium uppercase tracking-wide text-ink underline underline-offset-2 disabled:opacity-50"
                >
                  Refresh from post
                </button>
              </div>
              {visual ? (
                <>
                  <p className="mt-1.5 text-sm text-ink">{visual.idea}</p>
                  <p className={`mt-1 text-[11px] ${isVisualStale ? 'text-status-warning' : 'text-graphite'}`}>
                    {isVisualStale ? 'Post changed. Refresh visual to sync the image prompt.' : 'Visual and prompt are synced with this draft.'}
                  </p>
                  {visualError ? <p className="mt-1 text-[11px] text-status-danger">{visualError}</p> : null}
                </>
              ) : (
                <>
                  <p className="mt-2 text-xs text-graphite">No visual concept yet. Refresh from post to generate one.</p>
                  {visualError ? <p className="mt-1 text-[11px] text-status-danger">{visualError}</p> : null}
                </>
              )}
            </div>

            {/* Image prompt */}
            <div className="rounded-xl border border-line bg-bone-raised p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-xs font-medium uppercase tracking-wider text-graphite">04 / Image</h3>
                  <p className="mt-0.5 text-[11px] text-graphite">Generate an original visual from the prompt.</p>
                </div>
                <button
                  onClick={() => void handleGenerateImage()}
                  disabled={!visual?.imagePrompt || isVisualStale || imageBusy || actionsLocked}
                  title={isVisualStale ? 'Refresh the visual concept first so the prompt matches this post.' : undefined}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-2.5 py-1.5 text-[11px] font-medium text-bone transition-transform active:scale-[0.98] hover:opacity-90 disabled:opacity-50"
                >
                  <ImageIcon className="size-3.5" aria-hidden />
                  {imageBusy ? 'Generating…' : imageUrl ? 'Regenerate' : 'Generate'}
                </button>
              </div>

              {imageError && (
                <p role="alert" className="mt-2 text-[11px] text-status-danger">{imageError}</p>
              )}

              {imageUrl ? (
                <div className="mt-3 overflow-hidden rounded-lg border border-line bg-bone">
                  <img src={imageUrl} alt="Generated visual for this post" className="max-h-56 w-full object-cover" />
                  <div className="flex items-center gap-3 px-2.5 py-2">
                    <button
                      onClick={() => void handleDownloadImage()}
                      className="inline-flex items-center gap-1 text-[10px] font-medium text-ink hover:text-ink/70"
                    >
                      <Download className="size-3" aria-hidden />
                      Download
                    </button>
                    <button
                      onClick={() => void persistImageUrl(null).then(() => setImageUrl(null))}
                      className="text-[10px] font-medium text-graphite hover:text-status-danger"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ) : (
                <p className="mt-2 text-xs text-graphite">
                  No image yet. Generate one here, or copy the prompt and use your own tool.
                </p>
              )}

              {visual?.imagePrompt ? (
                <>
                  <div className="mt-3 flex items-center justify-between">
                    <p className="text-[10px] font-medium uppercase tracking-wider text-stone">Prompt</p>
                    <button
                      onClick={() => setShowImagePrompt(!showImagePrompt)}
                      className="text-[10px] font-medium uppercase tracking-wide text-ink underline underline-offset-2"
                    >
                      {showImagePrompt ? 'Hide' : 'Show'}
                    </button>
                  </div>
                  {showImagePrompt && (
                    <div className="mt-1.5 rounded-lg bg-bone p-2.5">
                      <p className="whitespace-pre-wrap text-xs leading-relaxed text-graphite">{visual.imagePrompt}</p>
                    </div>
                  )}
                  <p className={`mt-2 text-[11px] ${isVisualStale ? 'text-status-warning' : 'text-graphite'}`}>
                    {isVisualStale ? 'Prompt may be stale after edits. Refresh visual concept first.' : 'Prompt is synced with your latest visual concept.'}
                  </p>
                  <div className="mt-1.5 flex items-center gap-3">
                    <button
                      onClick={() => void handleCopyImagePrompt()}
                      className="text-[10px] font-medium text-ink hover:text-ink/70"
                    >
                      {copyPromptState === 'copied' ? 'Copied prompt' : copyPromptState === 'error' ? 'Copy failed' : 'Copy prompt'}
                    </button>
                    <button
                      onClick={() => void handleCopyPostPackage()}
                      className="text-[10px] font-medium text-ink hover:text-ink/70"
                    >
                      {copyBundleState === 'copied' ? 'Copied full package' : copyBundleState === 'error' ? 'Copy failed' : 'Copy post + prompt'}
                    </button>
                  </div>
                </>
              ) : (
                <p className="mt-2 text-xs text-graphite">No prompt available yet. Refresh visual concept to generate one.</p>
              )}
            </div>

            {/* Review / approvals */}
            <DraftReviewPanel draftId={draft.id} personaId={draft.personaId} canReview={true} viewerRepId={viewerRepId} />

            {/* Recorded outcome — only a posted draft has a history row to tag. */}
            {draft.status === 'posted' && (
              <div className="rounded-xl border border-line bg-bone-raised p-4" aria-label="Record outcome">
                <h3 className="inline-flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-graphite">
                  <TrendingUp className="size-3.5" aria-hidden />
                  Record outcome
                </h3>
                {!outcomeHistoryId ? (
                  <p className="mt-2 text-[12px] text-status-warning">
                    No posted history row was found for this draft, so an outcome cannot be recorded yet.
                  </p>
                ) : (
                  <div className="mt-3 space-y-3">
                    <div>
                      <p id="outcome-real-label" className="text-[11px] font-medium uppercase tracking-wider text-stone">
                        Led to a real outcome?
                      </p>
                      <div role="group" aria-labelledby="outcome-real-label" className="mt-1.5 flex gap-1.5">
                        {([
                          ['yes', 'Yes'],
                          ['no', 'No'],
                        ] as const).map(([value, label]) => (
                          <button
                            key={value}
                            type="button"
                            aria-pressed={ledToRealOutcome === value}
                            onClick={() => setLedToRealOutcome(value)}
                            className={`rounded-full border px-3 py-1 text-[12px] transition-colors ${
                              ledToRealOutcome === value
                                ? 'border-ink bg-solid text-on-solid'
                                : 'border-line text-graphite hover:text-ink'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                      {OUTCOME_METRICS.map(({ key, label }) => (
                        <label key={key} className="block">
                          <span className="text-[10px] font-medium uppercase tracking-wide text-stone">{label}</span>
                          <input
                            type="number"
                            min={0}
                            inputMode="numeric"
                            value={outcomeMetrics[key] ?? ''}
                            onChange={(event) => setOutcomeMetrics((prev) => ({ ...prev, [key]: event.target.value }))}
                            placeholder="—"
                            className="mt-0.5 w-full rounded-lg border border-line bg-bone px-2 py-1.5 text-[12px] text-ink outline-none transition-colors focus:border-cobalt"
                          />
                        </label>
                      ))}
                    </div>

                    {outcomeError && (
                      <p role="alert" className="text-[12px] text-status-danger">{outcomeError}</p>
                    )}

                    <button
                      type="button"
                      onClick={() => void submitOutcome()}
                      disabled={outcomeSaving === 'saving'}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-transform active:scale-[0.98] hover:opacity-90 disabled:opacity-50"
                    >
                      {outcomeSaving === 'saving' ? 'Saving…' : outcomeSaving === 'saved' ? 'Saved' : 'Record outcome'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Revision history */}
            {showRevisions && (
              <div className="rounded-xl border border-line bg-bone-raised p-4">
                <h3 className="text-xs font-medium uppercase tracking-wider text-graphite">Saved versions</h3>
                {revisions.length === 0 ? (
                  <p className="mt-2 text-[12px] text-graphite">No saved versions yet.</p>
                ) : (
                  <ul className="mt-2 max-h-64 space-y-1.5 overflow-y-auto">
                    {revisions.map((rev, idx) => (
                      <li key={rev.id} className="rounded-lg bg-bone px-2.5 py-2">
                        <p className="line-clamp-2 text-[12px] text-ink">{rev.caption || '(empty)'}</p>
                        <div className="mt-1 flex items-center justify-between gap-2">
                          <span className="text-[10px] text-stone">
                            {new Date(rev.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                            {idx === 0 ? ' · latest' : ''}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleRestoreRevision(rev.id)}
                            disabled={restoring}
                            className="text-[10px] font-medium text-cobalt-ink hover:underline disabled:opacity-50"
                          >
                            Restore
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Quick Actions */}
            <div className="rounded-xl border border-line bg-bone-raised p-4">
              <h3 className="text-xs font-medium uppercase tracking-wider text-graphite">Adjust</h3>
              <div className="mt-2 grid grid-cols-2 gap-1.5">
                <AdjustButton label="More Technical" onClick={() => void handleRegenerate('technical')} disabled={actionsLocked} active={regenerating === 'technical'} />
                <AdjustButton label="More Personal" onClick={() => void handleRegenerate('personal')} disabled={actionsLocked} active={regenerating === 'personal'} />
                <AdjustButton label="Shorter" onClick={() => void handleRegenerate('shorter')} disabled={actionsLocked} active={regenerating === 'shorter'} />
                <AdjustButton label="Longer" onClick={() => void handleRegenerate('longer')} disabled={actionsLocked} active={regenerating === 'longer'} />
              </div>
            </div>

            {/* Platform */}
            <div className="rounded-xl border border-line bg-bone-raised p-4">
              <h3 className="text-xs font-medium uppercase tracking-wider text-graphite">Platform</h3>
              <div className="mt-2 flex gap-1.5">
                {[
                  { id: 'linkedin', enabled: true },
                  { id: 'x', enabled: true },
                  { id: 'instagram', enabled: false, reason: 'Instagram draft generation is not available yet.' },
                ].map((p) => (
                  <button
                    key={p.id}
                    onClick={() => {
                      if (!p.enabled) return
                      void handleRegenerate(`platform:${p.id}`)
                    }}
                    disabled={actionsLocked || !p.enabled}
                    title={p.reason}
                    className={`flex-1 rounded-lg px-2 py-1.5 text-xs capitalize ${
                      normalizeDraftWorkspacePlatform(draft.platform) === p.id
                        ? 'bg-solid text-on-solid'
                        : 'bg-ink/5 text-graphite hover:bg-ink/10'
                    }`}
                  >
                    {p.id}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-graphite">Instagram draft regeneration is disabled until platform-specific generation is available.</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

const REVIEW_LABELS: Record<string, string> = {
  UNVERIFIED_METRIC: 'A number is not tied to your own measurement or a cited source.',
  INSTRUCTION_LEAKAGE: 'Writing instructions leaked into the post. Remove the meta commentary.',
  TEMPLATE_MARKER: 'A placeholder or template marker was left in the text.',
  EM_DASH: 'Em dash found. Use a comma or a period.',
  NEEDS_PARAGRAPHS: 'Add blank lines between paragraphs so the post is readable.',
  PARAGRAPH_TOO_LONG: 'A paragraph runs longer than three sentences.',
  TOO_SHORT: 'The post is too short to be useful. Add the specific detail.',
  TOO_LONG: 'The post is too long. Cut to the insight.',
  TRUNCATED: 'A sentence appears to be cut off mid-thought.',
  BAD_SPACING: 'A number is jammed against a word ("under10"). Add a space.',
  GRAMMAR_ERROR: 'A repeated-word grammar error (for example "each additional added").',
  INCOMPLETE_END: 'The post does not end with punctuation.',
  LISTICLE: 'This reads as a numbered listicle. Rewrite as a single argument.',
  LISTICLE_OPENER: 'This opens with "here are…". Lead with the insight instead.',
  EMOJI: 'Emojis were found. Remove them.',
  HASHTAGS: 'More than two hashtags. Remove them.',
  EXCLAMATION: 'The post ends with an exclamation mark.',
}

function reviewLabel(code: string): string {
  if (REVIEW_LABELS[code]) return REVIEW_LABELS[code]
  if (code.startsWith('BANNED:')) return `Banned phrase ${code.slice(6).trim()} — remove it.`
  if (code.startsWith('HOOK:')) return 'This hook matches a banned pattern. Try a different opening.'
  return code
}

function formatSavedAt(iso: string): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  return new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function SaveStatus({ status, savedAt, onRetry }: { status: 'idle' | 'saving' | 'saved' | 'error'; savedAt?: string; onRetry: () => void }) {
  if (status === 'saving') return <span className="text-xs text-status-warning">Saving…</span>
  if (status === 'saved') {
    const at = savedAt ? formatSavedAt(savedAt) : ''
    return <span className="text-xs text-status-success">{at ? `Saved · ${at}` : 'Saved'}</span>
  }
  if (status === 'error') {
    return (
      <span className="text-xs text-status-danger">
        Couldn&apos;t save your edit —{' '}
        <button type="button" onClick={onRetry} className="underline underline-offset-2 hover:text-status-danger">
          retry
        </button>
      </span>
    )
  }
  return null
}

function AdjustButton({ label, onClick, disabled = false, active = false }: { label: string; onClick: () => void; disabled?: boolean; active?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`rounded-lg border px-2 py-1.5 text-xs disabled:opacity-50 ${
        active
          ? 'border-ink bg-solid text-on-solid'
          : 'border-line text-graphite hover:border-line hover:text-ink'
      }`}
    >
      {active ? 'Regenerating...' : label}
    </button>
  )
}

function FlowStageCard({
  label,
  title,
  detail,
  status,
}: {
  label: string
  title: string
  detail: string
  status: FlowStageStatus
}) {
  const toneClass = status === 'complete'
    ? 'border-status-success/30 bg-status-success/5'
    : status === 'active'
      ? 'border-cobalt/30 bg-cobalt/[0.05]'
      : status === 'attention'
        ? 'border-status-warning/35 bg-status-warning/8'
        : 'border-line bg-bone-raised'

  const statusLabel = status === 'complete'
    ? 'Complete'
    : status === 'active'
      ? 'In progress'
      : status === 'attention'
        ? 'Needs refresh'
        : 'Pending'

  return (
    <article className={`rounded-lg border px-3 py-2.5 ${toneClass}`}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-mono-medium text-[10px] uppercase tracking-[0.12em] text-stone">{label} / {title}</p>
        <span className="rounded bg-bone px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-[0.08em] text-graphite">
          {statusLabel}
        </span>
      </div>
      <p className="mt-1.5 text-[12px] leading-relaxed text-graphite">{detail}</p>
    </article>
  )
}

function isVisualData(input: unknown): input is VisualData {
  if (!input || typeof input !== 'object') return false
  const candidate = input as Record<string, unknown>
  return typeof candidate.idea === 'string' && typeof candidate.imagePrompt === 'string'
}

function normalizeCaptionForVisual(caption: string): string {
  return caption.replace(/\s+/g, ' ').trim()
}

function buildVisualData(caption: string, sourceMaterial: string, platform: string): VisualData {
  const safeCaption = caption.trim()
  // An empty post has no visual concept. Returning an empty package keeps the
  // flow stage "pending" instead of showing a broken "focused on ." prompt.
  if (!safeCaption) return { idea: '', imagePrompt: '' }
  const concept = generateVisualConcept({
    postText: safeCaption,
    platform: normalizeDraftWorkspacePlatform(platform),
    angle: sourceMaterial,
    topic: sourceMaterial,
    coreDetail: safeCaption.slice(0, 140),
    tone: 'confident',
  })

  return {
    idea: concept.visualIdea,
    imagePrompt: concept.imagePrompt,
  }
}

function clipText(value: string, max: number): string {
  if (value.length <= max) return value
  return `${value.slice(0, max - 1).trimEnd()}...`
}
