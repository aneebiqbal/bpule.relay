import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest } from '@/lib/upwork-os/api-context'
import { reviewProposalQuality } from '@/lib/upwork-os/quality'
import { detectRole } from '@/lib/upwork-os/matching'
import { readUpworkJobFacts } from '@/lib/upwork/facts'
import { resolveScreeningQuestions } from '@/lib/upwork/screening-state'
import type { UpworkScreeningAnswer } from '@/lib/domain/types'

export const dynamic = 'force-dynamic'

/**
 * POST /api/upwork-os/proposals/review
 * Body: { jobId, text, profileId?, screeningAnswers? }
 *
 * Automated, actionable proposal critique. It never sends anything; a human
 * always reviews. Blocking issues are the ones a rep must fix before submitting.
 */
export async function POST(request: Request) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()

  let body: { jobId?: string; text?: string; profileId?: string; screeningAnswers?: UpworkScreeningAnswer[] }
  try {
    body = await request.json()
  } catch {
    return badRequest('Invalid JSON.')
  }
  const text = typeof body.text === 'string' ? body.text : ''
  const jobId = typeof body.jobId === 'string' ? body.jobId : ''
  if (!text.trim() || !jobId) return badRequest('jobId and text are required.')

  try {
    const job = await ctx.store.getUpworkJob(jobId)
    if (!job || job.organizationId !== ctx.authCtx.orgId) {
      return NextResponse.json({ error: 'Job not found.' }, { status: 404 })
    }
    const facts = readUpworkJobFacts(job.rawInput ?? [job.title, job.description].filter(Boolean).join('\n'))
    const role = detectRole(job.title, facts.title ?? job.description)

    let evidence: string[] = []
    let knownTerms: string[] = []
    let allowedNumbers: string[] = []
    if (body.profileId) {
      const evidenceBundle = await ctx.store.getProfileEvidence(body.profileId).catch(() => null)
      if (evidenceBundle) {
        evidence = (evidenceBundle.proofCards ?? []).filter((card) => card.verified || card.sourceType === 'approved_fact').map((card) => `${card.capability}: ${card.safeClaim}`)
        knownTerms = (evidenceBundle.proofCards ?? []).flatMap((card) => [card.capability, ...(card.tags ?? [])])
        allowedNumbers = evidenceBundle.proofCards.flatMap((card) => ((`${card.capability} ${card.safeClaim}`).match(/\d[\d,.]*\s*(?:%|k|x|\+)?/gi) ?? []).map((n) => n.replace(/\s+/g, '').toLowerCase()))
      }    }

    const review = reviewProposalQuality({
      text,
      job,
      facts,
      role,
      allowedNumbers,
      knownTerms,
      evidence,
      screeningQuestions: resolveScreeningQuestions(job.screeningQuestionsState, job.screeningQuestions).asked,
      screeningAnswers: body.screeningAnswers ?? [],
    })
    return NextResponse.json({ review, role: { key: role.key, label: role.label }, automated: true })
  } catch (error) {
    return serverError(error)
  }
}
