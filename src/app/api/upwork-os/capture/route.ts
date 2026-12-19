import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest, loadOrgUpworkSenders } from '@/lib/upwork-os/api-context'
import { recordCapture, findJobByIdentity, matchJobOrgWide, freshnessForJob, loadOrgPolicy } from '@/lib/upwork-os/service'
import { extractUpworkJob, type ExtractedUpworkJob } from '@/lib/upwork-v2'
import { readUpworkJobFacts } from '@/lib/upwork/facts'
import { computeUpworkScore } from '@/lib/score/upwork-rubric'
import { canonicalJobIdentity } from '@/lib/upwork-os/identity'
import { postedAtFromHoursAgo } from '@/lib/upwork-os/freshness'
import { buildRequirement } from '@/lib/professional-suitability/requirements'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

/**
 * POST /api/upwork-os/capture
 *
 * The improved capture workflow. Accepts a pasted job, a URL, a canonical id
 * and optional client context. It extracts, deduplicates by canonical identity,
 * versions the capture and evaluates the job against every eligible profile.
 * Nothing is ever fabricated: missing fields stay null and are labelled.
 */
export async function POST(request: Request) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()

  let body: { rawText?: string; url?: string; canonicalId?: string; clientContext?: string }
  try {
    body = await request.json()
  } catch {
    return badRequest('Invalid JSON.')
  }
  const rawText = typeof body.rawText === 'string' ? body.rawText : ''
  if (rawText.trim().length < 50) return badRequest('Paste a real job post (at least a few sentences).')

  try {
    const result = await extractUpworkJob({ rawText, url: body.url })
    if (result.error || !result.job) {
      return NextResponse.json({ error: 'Extraction failed. Paste the full job post.', degraded: result.degraded }, { status: 422 })
    }
    const job = result.job
    const facts = readUpworkJobFacts(rawText)
    const title = job.title ?? facts.title ?? 'Unknown Job'
    const description = job.description ?? facts.descriptionText ?? ''
    const postedAt = postedAtFromHoursAgo(facts.posted.hoursAgo, new Date())

    const extractedSkills = [...new Set([...(job.skills ?? []).map((s) => s.toLowerCase().trim()), ...facts.skills])].filter(Boolean)
    // Requirements are classified before they are stored: product categories
    // ("SaaS"), generic tooling ("Git") and ambiguous terms ("AI") never become
    // mandatory capabilities unless the role and context actually require them.
    const requirement = buildRequirement({
      title,
      description,
      requiredSkills: extractedSkills,
      yearsExperience: facts.experience.yearsRequired,
      experienceLevel: facts.experience.level,
    })

    const extractedFields: Record<string, unknown> = {
      title,
      description,
      skills: requirement.mandatoryCapabilities,
      preferredSkills: requirement.preferredCapabilities,
      productCategories: requirement.productCategories,
      requirementVersion: requirement.version,
      businessObjectives: requirement.businessObjectives,
      commercialConstraints: requirement.commercialConstraints,
      exclusions: requirement.exclusions,
      unknown: requirement.unknown,
      budget: job.budget ?? (facts.rate.type === 'fixed' ? facts.rate.fixedBudget : null),
      hourlyRateMin: job.hourlyRateMin ?? (facts.rate.type === 'hourly' ? facts.rate.hourlyMin : null),
      hourlyRateMax: job.hourlyRateMax ?? (facts.rate.type === 'hourly' ? facts.rate.hourlyMax : null),
      experienceLevel: job.experienceLevel ?? facts.experience.level ?? null,
      duration: job.duration ?? facts.duration.label ?? null,
      weeklyHours: job.weeklyHours ?? facts.weeklyHours.label ?? null,
      engagementType: job.engagementType ?? facts.engagement ?? null,
      proposalCount: facts.proposals.count ?? job.proposalCount ?? null,
      proposalRange: facts.proposals.range ?? null,
      proposalEvidence: facts.proposals.evidence ?? null,
      connectsCost: facts.connects ?? job.connectsCost ?? null,
      postedHoursAgo: facts.posted.hoursAgo ?? null,
      postedAt,
      client: facts.client,
      paymentVerified: facts.client.paymentVerified,
      clientSpend: facts.client.totalSpent,
      clientHireRate: facts.client.hireRate,
      clientRating: facts.client.rating,
      clientLocation: facts.client.location,
      locationRestrictions: job.locationRestrictions ?? [],
      screeningQuestions: job.screeningQuestions?.length ? job.screeningQuestions : facts.screeningQuestions,
      screeningQuestionsState: job.screeningQuestions?.length ? 'known_present' : facts.screeningQuestionsState,
      applicationRequirements: job.applicationRequirements?.length ? job.applicationRequirements : facts.applicationRequirements,
      startUrgency: facts.start.urgency,
      suspicious: facts.suspicious,
      completeness: facts.completeness,
      rejectedSignals: facts.rejectedSignals,
      language: facts.language,
      clientContext: body.clientContext ?? null,
    }

    const identity = canonicalJobIdentity({ url: body.url, canonicalId: body.canonicalId, title, description })
    const existingJobId = await findJobByIdentity(ctx.store, ctx.authCtx.orgId, identity)

    let jobId: string
    let duplicate: boolean
    if (existingJobId) {
      jobId = existingJobId
      duplicate = true
    } else {
      const created = await ctx.store.createUpworkJob({
        title,
        description,
        budgetMin: (extractedFields.budget as number | null) ?? null,
        budgetMax: (extractedFields.budget as number | null) ?? null,
        hourlyRateMin: (extractedFields.hourlyRateMin as number | null) ?? null,
        hourlyRateMax: (extractedFields.hourlyRateMax as number | null) ?? null,
        requiredSkills: requirement.mandatoryCapabilities,
        urgencySignal: facts.start.urgency === 'asap' ? 'urgent' : facts.start.urgency === 'soon' ? 'high' : null,
        rawInput: rawText,
        tags: buildTags(job, facts),
        screeningQuestions: (extractedFields.screeningQuestions as string[]) ?? [],
        screeningQuestionsState: (extractedFields.screeningQuestionsState as 'known_absent' | 'known_present' | 'unknown') ?? 'unknown',
        applicationRequirements: (extractedFields.applicationRequirements as string[]) ?? [],
        engagementType: (extractedFields.engagementType as string | null) ?? null,
        weeklyHours: (extractedFields.weeklyHours as string | null) ?? null,
        duration: (extractedFields.duration as string | null) ?? null,
        experienceLevel: (extractedFields.experienceLevel as string | null) ?? null,
        proposalCount: (extractedFields.proposalCount as number | null) ?? undefined,
        connectsCost: (extractedFields.connectsCost as number | null) ?? undefined,
      })
      jobId = created.id
      duplicate = false

      const score = computeUpworkScore({
        budgetMin: created.budgetMin,
        budgetMax: created.budgetMax,
        hourlyRateMin: created.hourlyRateMin,
        hourlyRateMax: created.hourlyRateMax,
        proposalCount: created.proposalCount,
        requiredSkills: created.requiredSkills,
        urgencySignal: created.urgencySignal,
        description: created.description,
        rawInput: rawText,
        title: created.title,
      })
      await ctx.store.updateUpworkJobScore(created.id, {
        total: score.total,
        verdict: score.verdict,
        canonicalScore: score.canonical.score,
        scoreVersion: score.canonical.version,
        scoreBreakdown: { dimensions: score.canonical.dimensions, reasons: score.canonical.reasons, watchOut: score.canonical.watchOut },
        jobFacts: facts,
      })
    }

    const capture = await recordCapture(ctx.store, ctx.authCtx.orgId, {
      jobId,
      url: body.url ?? null,
      rawInput: rawText,
      extractedFields,
      extractionVersion: 'upwork_extract_v2',
      provider: result.diagnostics.provider,
      degraded: result.degraded,
      capturedBy: ctx.authCtx.repId,
    })

    const savedJob = await ctx.store.getUpworkJob(jobId)
    const senders = await loadOrgUpworkSenders(ctx.store, ctx.authCtx)
    const policy = await loadOrgPolicy(ctx.store, ctx.authCtx.orgId)
    const [matches, freshness] = await Promise.all([
      savedJob ? matchJobOrgWide(ctx.store, savedJob, senders) : Promise.resolve(null),
      savedJob ? freshnessForJob(ctx.store, savedJob, policy) : Promise.resolve(null),
    ])

    return NextResponse.json({
      jobId,
      duplicate,
      identity,
      capture,
      extracted: extractedFields,
      score: savedJob
        ? { canonical: savedJob.canonicalScore ?? (savedJob.score != null ? Math.round(savedJob.score * 10) : null), verdict: savedJob.verdict }
        : null,
      matches,
      freshness,
      degraded: result.degraded,
    })
  } catch (error) {
    return serverError(error)
  }
}

function buildTags(job: ExtractedUpworkJob, facts: ReturnType<typeof readUpworkJobFacts>): string[] {
  const tags = new Set<string>()
  const text = `${job.title} ${job.description}`.toLowerCase()
  if (/\b(?:mobile|ios|android|react native|flutter)\b/.test(text)) tags.add('mobile')
  if (/\b(?:web|frontend|backend|full[- ]?stack)\b/.test(text)) tags.add('web')
  if (/\b(?:devops|ci\/cd|cloud|aws|gcp|azure)\b/.test(text)) tags.add('devops')
  if (/\b(?:ai|llm|rag|machine learning|openai)\b/.test(text)) tags.add('ai')
  if (/\b(?:fintech|payment|banking)\b/.test(text)) tags.add('fintech')
  if (/\b(?:health|medical|hipaa)\b/.test(text)) tags.add('healthcare')
  if (job.engagementType) tags.add(job.engagementType.toLowerCase().replace(/[\s-]/g, '_'))
  if (facts.experience.level === 'expert') tags.add('senior')
  return [...tags]
}
