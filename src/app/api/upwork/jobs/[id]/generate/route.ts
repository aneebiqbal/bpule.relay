import { NextResponse } from 'next/server'
import { isDemoMode } from '@/lib/ai/config'
import { getCurrentUser } from '@/lib/auth/current'
import { createScoutStore } from '@/lib/store'
import { generate } from '@/lib/ai/runtime'
import { simpleHash } from '@/lib/ai/cache'
import { injectStyleCard } from '@/lib/style/inject'
import { sanitizeDraft } from '@/lib/facts/sanitize'
import { evaluateCoverLetter, evaluateScreeningAnswers, hasGenericShape, summarizeApplicationGate } from '@/lib/upwork/application-gate'
import { pickUpworkProfile } from '@/lib/upwork-v2'
import { selectApprovedPortfolio } from '@/lib/upwork/portfolio'
import { resolveRecipientIdentity } from '@/lib/identity/contract'
import { evaluateCommunication } from '@/lib/relay/message-forge'
import { canActOnUpworkJob } from '@/lib/upwork/scope'
import { AI_TELL_PHRASES, BANNED_PHRASES } from '@/lib/writing/engine'
import { checkHumanization, rewriteToHumanize } from '@/lib/ai/humanization'
import { rankProfilesForOpportunity, recommendBestProfile } from '@/lib/profile-match'
import {
  assignedProfileName,
  filterAssignedProfilesByChannel,
  listAssignedProfiles,
  listAssignedProfilesForRep,
} from '@/lib/profiles/assigned-profiles'
import { getAuthContext } from '@/lib/auth/organization'
import { getKnowledgeVersionBlock } from '@/lib/knowledge/service'
import type { Profile } from '@/lib/domain/types'
import { resolveScreeningQuestions } from '@/lib/upwork/screening-state'
import { getConversation, conversationContext } from '@/lib/upwork-os/service'
import {
  buildSalesGenerationContext,
  formatEvidenceBlock,
  formatProfileBlock,
  formatTargetBlock,
  findUnsupportedClaims,
  toClaimableText,
  toAllowedNumbers,
} from '@/lib/generation/sales-context'

export const dynamic = 'force-dynamic'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * POST /api/upwork/jobs/[id]/generate
 * Body: { profileId, proofId? }
 * Returns: { draft: { text, selfCheck, ... } }
 *
 * Generate an Upwork proposal using the same premium writing engine as leads,
 * but with Upwork-specific strategy and proof matching.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const startedAt = Date.now()
  // Demo-mode ids are not UUIDs; the guard protects the real store only.
  if ((!UUID_PATTERN.test(id)) && !isDemoMode()) {
    return NextResponse.json({ error: 'Job id must be a UUID.' }, { status: 400 })
  }

  let body: { profileId?: string; proofId?: string; generationMode?: 'standard' | 'premium'; repId?: string; instruction?: string; approach?: string }
  try {
    body = await request.json()
  } catch {
    body = {}
  }

  const generationMode = body.generationMode === 'premium' ? 'premium' : 'standard'
  // Revenue OS instruction: an optional, rep-authored editing direction
  // ("shorter", "more technical", "answer screening questions"). It never
  // overrides the ground rules; it shapes the pass.
  const instruction = typeof body.instruction === 'string' ? body.instruction.trim().slice(0, 400) : ''
  const approach = typeof body.approach === 'string' ? body.approach.trim().slice(0, 200) : ''

  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const store = await createScoutStore()
  const job = await store.getUpworkJob(id)
  if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 })

  // Only Upwork-capable profiles assigned to this rep. An owned-but-unassigned
  // LinkedIn profile must never appear here, and an assigned Upwork identity
  // whose profile someone else owns must still be eligible.
  const authCtx = await getAuthContext()
  if (!authCtx) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  if (job.organizationId !== authCtx.orgId) {
    return NextResponse.json({ error: 'Job not found' }, { status: 404 })
  }
  // One operational scope decides both read and action authority; a manager
  // may prepare work for a managed teammate, a rep only their own jobs.
  const repScope = await store.resolveUpworkRepScope()
  if (!canActOnUpworkJob(repScope, job.ownerRepId)) {
    return NextResponse.json({ error: 'You do not have access to this job.' }, { status: 403 })
  }

  // On-behalf: an admin/owner may act for any org rep; a manager only for a
  // rep inside their managed scope. A client-supplied repId is never trusted
  // on its own.
  const requestedRepId = typeof body.repId === 'string' ? body.repId : null
  const isAdmin = Boolean(authCtx.isAdmin || authCtx.isOwner)
  let actingRepId = user.rep.id
  if (requestedRepId && requestedRepId !== user.rep.id) {
    const managerInScope = Boolean(authCtx.isManager) && canActOnUpworkJob(repScope, requestedRepId)
    if (!isAdmin && !managerInScope) {
      return NextResponse.json({ error: 'Not authorized to generate for another rep.' }, { status: 403 })
    }
    if (isAdmin) {
      const { data: repRow } = await store
        .getSupabaseClient()
        .from('reps')
        .select('id')
        .eq('id', requestedRepId)
        .eq('organization_id', authCtx.orgId)
        .maybeSingle()
      if (!repRow) {
        return NextResponse.json({ error: 'That rep is not in your organization.' }, { status: 403 })
      }
    }
    actingRepId = requestedRepId
  }

  const [assignedProfiles, facts, plays] = await Promise.all([
    actingRepId === user.rep.id
      ? listAssignedProfiles()
      : listAssignedProfilesForRep(authCtx.orgId, actingRepId),
    store.listFacts(),
    store.listPlays(),
  ])
  const upworkProfiles = filterAssignedProfilesByChannel(assignedProfiles, 'upwork')
  const profiles = upworkProfiles.map((a) => a.profile)

  // Never trust a client-selected profile: it must be one of the eligible
  // Upwork-capable profiles assigned to the acting rep. An ineligible id is
  // rejected, not silently replaced — a silent fallback would generate in a
  // profile the rep never chose and attribute it to them. With no explicit
  // choice the best-ranked identity is used, never list order.
  const profileMatches = await rankProfilesForOpportunityForUpwork(job, profiles, store)
  const requestedProfileId = typeof body.profileId === 'string' ? body.profileId : null
  const pickedProfile = pickUpworkProfile(profiles, profileMatches, requestedProfileId)
  const profile = pickedProfile.profile

  if (requestedProfileId && !profile) {
    return NextResponse.json(
      { error: 'That profile is not assigned to you for Upwork. Select an eligible profile.' },
      { status: 403 },
    )
  }
  if (!profile) {
    return NextResponse.json({ error: 'No Upwork profile is assigned to you.' }, { status: 400 })
  }

  if (process.env.RELAY_PROFILE_DEBUG === '1') {
    console.info('[upwork/generate] eligibility', {
      actingRepId,
      orgId: authCtx.orgId,
      channel: 'upwork',
      eligibleProfileCount: profiles.length,
      eligibleIdentityCount: upworkProfiles.reduce((n, a) => n + a.assignedIdentityIds.length, 0),
      profileId: profile.id,
    })
  }

  const voiceProfile = await store.getVoiceProfile()
  const styleCard = injectStyleCard(voiceProfile?.styleCard)

  // Canonical profile evidence: verified proof cards, portfolio projects, role
  // history, reviews and approved claims. This is the only proof the proposal
  // may reference — never a second, prompt-local copy of profile facts.
  const evidence = await store.getProfileEvidence(profile.id)
  // The approved subset the rep may cite. Unverified proof stays in the
  // generator's context but is named here as not-approved, so an explicit
  // selection never quietly relies on it.
  const approvedPortfolio = selectApprovedPortfolio(job.requiredSkills ?? [], evidence)
  const budget = job.budgetMin || job.hourlyRateMin
    ? job.budgetMin
      ? `$${job.budgetMin}–$${job.budgetMax} fixed`
      : `$${job.hourlyRateMin}–$${job.hourlyRateMax}/hr`
    : null
  const screeningQuestions = job.screeningQuestions ?? []
  const { state: screeningState, asked: askedQuestions } = resolveScreeningQuestions(job.screeningQuestionsState, screeningQuestions)
  // Approved knowledge is the canonical company voice; a read failure must not
  // block a proposal, so it degrades to the profile-only context.
  const knowledge = await getKnowledgeVersionBlock(store.getSupabaseClient(), authCtx.orgId).catch(() => null)
  const generationContext = buildSalesGenerationContext({
    profile,
    evidence,
    knowledge,
    voice: voiceProfile?.styleCard ?? null,
    channel: 'upwork',
    target: {
      channel: 'upwork',
      title: job.title,
      description: job.description,
      requiredSkills: job.requiredSkills ?? [],
      budget,
      timeline: job.duration ?? job.weeklyHours ?? null,
      screeningQuestions: askedQuestions,
      applicationRequirements: job.applicationRequirements ?? [],
      tags: job.tags ?? [],
    },
    conversation: {
      priorMessages: (job.messages ?? [])
        .filter((m) => m.sentText)
        .map((m) => ({ direction: m.type === 'reply' ? 'inbound' : 'outbound', text: m.sentText as string, sentAt: m.sentAt })),
      alreadySentClaims: (job.messages ?? [])
        .filter((m) => m.type === 'cover' && m.sentText)
        .map((m) => m.sentText as string)
        .slice(0, 2),
    },
  })

  // An explicit proofId still wins, but only when it is real canonical proof.
  if (body.proofId) {
    const card = evidence.proofCards.find((c) => c.id === body.proofId)
    const item = evidence.proofItems.find((p) => p.id === body.proofId)
    const explicit = generationContext.rankedProof.find((p) => p.id === body.proofId)
      ?? (card
        ? {
            id: card.id,
            kind: 'proof_card' as const,
            title: card.capability,
            claim: card.safeClaim,
            url: /^https?:\/\/[^\s]+$/i.test(card.sourceReference ?? '') ? card.sourceReference!.trim() : null,
            technologies: card.tags,
            strength: card.strength,
            verified: card.verified,
            relevanceScore: 0,
            matchingTags: [],
          }
        : item
          ? {
              id: item.id,
              kind: 'proof_item' as const,
              title: item.projectSummary.split('.')[0] ?? item.projectSummary,
              claim: item.projectSummary,
              url: null,
              technologies: item.tags,
              strength: item.reviewQuote ? 'strong' as const : 'moderate' as const,
              verified: Boolean(item.permissionOnFile),
              relevanceScore: 0,
              matchingTags: [],
            }
          : null)
    if (explicit) {
      generationContext.rankedProof = [
        explicit,
        ...generationContext.rankedProof.filter((p) => p.id !== explicit.id),
      ]
    }
  }
  const matchedProof = generationContext.rankedProof[0] ?? null

  // Profile matching: the best suggestion travels with the response; the
  // profile actually used was resolved above.
  const bestProfileSuggestion = profileMatches[0] ?? null
  const currentProfileMatch = profile?.id
    ? profileMatches.find((p: { profileId: string }) => p.profileId === profile.id) ?? null
    : null

  const profileBlock = formatProfileBlock(generationContext)
  const evidenceBlock = formatEvidenceBlock(generationContext)
  const targetBlock = formatTargetBlock(generationContext)

  // Approved conversation memory: requirements, unanswered questions and
  // promises already made. The writer must not repeat a question the client has
  // answered or contradict an earlier commitment.
  const conversationRow = await getConversation(store, id).catch(() => null)
  const memory = conversationContext(conversationRow)
  const memoryBlock = memory
    ? [
        '\n## CLIENT CONVERSATION MEMORY (authoritative — do not contradict it)',
        `Relationship state: ${memory.relationshipState}`,
        memory.agreedRequirements.length ? `Agreed requirements: ${memory.agreedRequirements.join('; ')}` : null,
        memory.unresolvedQuestions.length ? `Still unresolved: ${memory.unresolvedQuestions.join('; ')}` : null,
        memory.promises.length ? `Promises already made: ${memory.promises.join('; ')} — never promise these again.` : null,
      ].filter(Boolean).join('\n')
    : ''

  // Length follows the job, not a fixed band: a two-line bug fix and a complex
  // architecture role should not read the same length.
  const complexity = [
    (job.description ?? '').length > 1200,
    (job.requiredSkills ?? []).length > 6,
    askedQuestions.length > 2,
    (job.applicationRequirements ?? []).length > 2,
  ].filter(Boolean).length
  const wordBand: [number, number] = complexity >= 2 ? [120, 220] : complexity === 1 ? [90, 180] : [60, 120]

  const systemPrompt = [
    'You are a senior Upwork proposal strategist. The proposal is copy-pasted by a human; you never send anything yourself.',
    '',
    styleCard ? `SENDER VOICE (mandatory):\n${styleCard}` : '',
    '',
    '## UPWORK PROPOSAL STRATEGY',
    '',
    'Busy clients skim 50+ proposals. Yours must stand out in the first 2 lines.',
    '',
    '### CRITICAL: REFERENCE THEIR SPECIFIC JOB',
    '- You MUST reference at least 2 specific details from the job description (project type, tech, problem, client need)',
    '- Use their EXACT terminology — if they say "Replit", say "Replit"',
    '- Mention their specific project name or core need in the hook',
    '',
    '### STRUCTURE (choose what fits this job — never force a template):',
    'Pick the shape that answers THIS job best. Natural options:',
    '- problem recognition → direct relevant proof → short approach',
    '- a specific technical observation → relevant experience → a useful question',
    '- proof first → how you would handle the issue',
    '- a short direct answer → relevant proof → close',
    'A small bug fix may be two or three sentences. A complex architecture role may',
    'carry a short plan. Do not pad to a fixed number of paragraphs.',

    '### OPENING (the first two sentences decide everything):',
    '- Do NOT restate the job title, the client, or their whole stack.',
    '- Never open with "I came across...", "Hi, I\'m...", "I have X+ years...",',
    '  "I understand you\'re looking for...", "Your app..." or "Your project...".',
    '- Prove you read the job: a direct experience, a specific technical observation,',
    '  a problem recognition, a proof-first line, a short question, or an outcome.',
    '- Vary the opening structure across proposals — never the same grammatical',
    '  opening every time.',
    '- Reference 1-3 concrete job signals (their stack, their problem, their scale)',
    '  in your own words. Never quote the job description back at them.',
    '- When you cite proof, use the proof item\'s OWN words. Do not paraphrase a',
    '  specific capability ("I build RAG pipelines and AI agents") into a',
    '  generality ("I have extensive experience in AI workflows").',

    '### PLAN (optional):',
    '- Include a plan only when the client has a debugging, migration or delivery',
    '  problem. Do not invent a timeline ("In the first three days...") unless the',
    '  job asks for one.',

    '### QUESTION (optional):',
    '- Ask one only if it reveals a real unknown, starts a technical conversation,',
    '  or changes the implementation. Otherwise end after the useful point.',
    '- Never ask "Would you like to discuss?" or "Let\'s connect."',

    '### CLOSING:',
    '- Do not add a formal closing unless it is natural. "Looking forward to',
    '  hearing from you", "I\'d love to discuss" and "Let\'s connect" are not',
    '  required — the proposal is often stronger without them.',
    '',
    '### CLIENT INSTRUCTIONS:',
    '- The job\'s application requirements are the client\'s instructions. Follow them exactly,',
    '  including any requested format, rate statement, portfolio link or answer length.',
    '',
    '### SCREENING QUESTIONS:',
    '- The proposal body must NOT contain the screening answers. Upwork shows them in separate fields.',
    '- Return each answer only in the questionAnswers array, answering that exact question.',
    '- Use real examples from the RELEVANT PROOF block, never generic statements',
    '- Keep answers 2-4 sentences each',
    '- If asked about availability/hours, be explicit',
    '- If asked about approach, give a concrete methodology',
    '',
    '### EXAMPLE SHAPE (illustrative only — never copy these words or facts):',
    '"I\'ve spent recent years on exactly this kind of integration work. At one',
    'previous client I debugged the callback and token-refresh path across several',
    'identity providers, so the provider-specific edge cases are familiar territory.',
    'I\'d start by tracing the callback flow for each provider, then look at',
    'retries and session state before changing anything. Which provider is failing',
    'most often right now?"',
    'It works because it names the exact problem, cites one real project, gives a',
    'concrete first step and asks one earned question — no generic marketing.',
    '',

    '### SELF-CHECK (rate before outputting):',
    '- Does the opening prove I read their specific job — without restating it?',
    '- Is the proof the strongest relevant evidence, not the most metadata?',
    '- Did I avoid all banned phrases and AI tells?',
    '- Is any question earned? Is any plan useful here?',
    '- Would a busy client stop scrolling and read this?',
    '',
    `### LENGTH: aim for ${wordBand[0]}-${wordBand[1]} words. Short wins on Upwork.`,
    '- Simple jobs stay short. Complex roles go longer only when the extra detail is useful.',
    '- Never a wall of text.',
    '- Write like a human consultant, not a cover letter. Conversational, direct.',
    '- Reference your actual past projects/products by name only when they appear in the RELEVANT PROOF block.',
    '',
    '### METRICS RULE:',
    '- ONLY include specific numbers/metrics that come from the RELEVANT PROOF block or the profile facts',
    '- NEVER invent a price, rate, budget or timeline. If a screening question asks for one, say it depends on scope and the client\'s review process — no specific number.',
    '- NEVER write "by %", "by [X]%", or placeholder metrics',
    "- If you don't have a specific metric, describe the outcome qualitatively instead",
    '- Example: "improved deployment speed" (NOT "improved deployment efficiency by %")',
    '',
    '### NO GENERIC CLAIMS:',
    '- Never write "I\'ve worked extensively...", "I understand the intricacies...",',
    '  "seamless", "robust", "cutting-edge", "leverage", "streamline",',
    '  "One of my recent projects involved...", "I am eager to...",',
    '  "I\'m well-equipped...", "ensures...", "scalable app/solution/platform".',
    '- Every sentence must carry a specific, checkable detail: a technology, a',
    '  project name from the proof block, a number, or the client\'s own problem.',
    '- If a sentence cannot be supported by the proof block or the job, delete it.',
    '- Do NOT add a sign-off or your name; the client already knows who you are.',

    '### NEVER USE:',
    '- "I came across your job posting..."',
    '- "I\'d love the opportunity..."',
    '- "With X+ years of experience..."',
    '- "I am confident that..."',
    '- "As you can see from my profile..."',
    '- Generic technology lists without context',
    '- Emojis, em dashes (!!!), exclamation marks',
    '- Any phrase that could apply to any job',
    '- "Building AI...", "Building [product]...", "Creating AI..." — these are generic first-contact openers that ignore the specific prospect',
    '- Placeholder metrics like "%", "[X]%", "by %" — if you dont have a real number, describe qualitatively',
    '',
    profileBlock,
    '',
    evidenceBlock,
    '',
    '### HARD RULES:',
    `- Claim ONLY facts from the SENDER PROFILE and RELEVANT PROOF blocks. Never fabricate experience, projects, clients, metrics or links.`,
    `- If a required skill is missing from the profile, acknowledge it honestly and explain how you'd ramp up.`,
    `- No banned phrases: ${BANNED_PHRASES.slice(0, 12).join(', ')}.`,
    `- No AI tells: ${AI_TELL_PHRASES.slice(0, 10).join(', ')}.`,
  ].filter(Boolean).join('\n\n')

  const screeningBlock = askedQuestions.length > 0
    ? `\nSCREENING QUESTION(S) — answer each one in the questionAnswers array only. Do NOT put these answers in the proposal body:\n${askedQuestions.map((q: string, i: number) => `  ${i + 1}. ${q}`).join('\n')}\n`
    : screeningState === 'unknown'
      ? '\nSCREENING QUESTIONS: unknown — the source never showed the application form. Do NOT invent or guess any screening questions, and do not write answers for questions that were not asked.\n'
      : ''

  const skillMatchBlock = currentProfileMatch
    ? `\nPROFESSIONAL SUITABILITY: ${currentProfileMatch.matchScore}/100. Matched: ${currentProfileMatch.matchingCapabilities.slice(0, 5).join(', ') || 'none'}. Missing: ${currentProfileMatch.missingCapabilities.slice(0, 3).join(', ') || 'none'}.\n`
    : ''

  // Application requirements are the client's instructions; the target block
  // drops them, so they get their own explicit section.
  const applicationInstructions = (job.applicationRequirements ?? []).map((r) => r?.trim()).filter(Boolean)
  const instructionsBlock = applicationInstructions.length > 0
    ? `\n## CLIENT APPLICATION INSTRUCTIONS (follow exactly)\n${applicationInstructions.map((r, i) => `${i + 1}. ${r}`).join('\n')}\n`
    : ''

  const userPrompt = [
    `Write a world-class Upwork proposal for this job. Make it impossible to ignore.`,
    '',
    targetBlock,
    '',
    memoryBlock,
    '',
    skillMatchBlock,
    screeningBlock,
    instructionsBlock,
    '',
    '## OUTPUT FORMAT',
    'Return JSON:',
    '{',
    '  "proposal": "the proposal text only — hook, proof, plan, question. No screening answers here.",',
    '  "questionAnswers": [{"question": "the exact screening question", "answer": "a direct answer grounded in the proof"}]',
    '  "self_check_passed": boolean,',
    '  "self_check_note": "specific reasons this proposal would/wouldn\'t win — be critical",',
    '  "quality_score": 1-10 — rate your own proposal on: hook specificity, proof relevance, plan actionability, question quality',
    '}',
  ].filter(Boolean).join('\n')

  const schema = {
    type: 'object',
    required: ['proposal', 'questionAnswers', 'self_check_passed', 'self_check_note', 'quality_score'],
    properties: {
      proposal: { type: 'string' },
      questionAnswers: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            question: { type: 'string' },
            answer: { type: 'string' },
          },
          required: ['question', 'answer'],
        },
      },
      self_check_passed: { type: 'boolean' },
      self_check_note: { type: 'string' },
      quality_score: { type: 'number', minimum: 1, maximum: 10 },
    },
  } as const

  type ProposalResult = {
    proposal: string
    questionAnswers: Array<{ question: string; answer: string }>
    self_check_passed: boolean
    self_check_note: string
    quality_score: number
  }

  // Premium adds reasoning depth and an opening-selection pass. No client-history
  // source is wired, so no "unknown" block is emitted — an unknown value must
  // never reach the prompt.
  const premiumBrief = generationMode === 'premium'
    ? `\n## PREMIUM MODE\n- Reason about the client's underlying problem before writing, not just the stated requirements.\n- Choose the strongest evidence for THIS job, not the item with the most metadata.\n- Draft two candidate openings, keep the stronger one, delete the other.\n- Use the sender's canonical voice; do not flatten it toward a house style.\n`
    : ''

  const instructionBrief = instruction
    ? `\n## REP EDIT DIRECTION\n${instruction}\n- Apply this direction without weakening any ground rule above. Keep every fact grounded in the profile or the proof block.`
    : ''
  const approachBrief = approach
    ? `\n## COMMUNICATION APPROACH\n${approach}\n- Write in this register while staying specific to this job and this client.`
    : ''

  // Runtime V3 handles provider routing: OpenCode Go → Groq → GPT → LongCat
  let best: ProposalResult | null = null

  try {
    const result = await generate<ProposalResult>({
      task: 'DEEP_WRITING',
      system: systemPrompt + premiumBrief + instructionBrief + approachBrief,
      user: userPrompt,
      schema: schema as unknown as Record<string, unknown>,
      maxTokens: generationMode === 'premium' ? 2048 : 1536,
      temperature: generationMode === 'premium' ? 0.5 : 0.6,
      ...(generationMode === 'premium' ? { tier: 'sol' as const } : {}),
      feature: 'upwork_proposal',
      callSite: askedQuestions.length > 0 ? 'upwork:proposal+screening_answers' : 'upwork:proposal',
      jobId: id,
      // formatTargetBlock clips the description; salt with the full job content
      // so editing past the clip invalidates the cached proposal.
      cacheSalt: simpleHash([
        job.title ?? '',
        job.description ?? '',
        (job.requiredSkills ?? []).join('|'),
        askedQuestions.join('|'),
        (job.applicationRequirements ?? []).join('|'),
      ].join('\n')),
    })
    best = result.data
  } catch {
    return NextResponse.json({ error: 'Generation failed. Please try again.' }, { status: 500 })
  }

  let proposal = best.proposal.trim()

  // Fix placeholder metrics: "by %", "[X]%", etc.
  proposal = proposal.replace(/\bby\s*%/g, 'significantly')
  proposal = proposal.replace(/\b%\s*(increase|reduction|improvement|faster|better|decrease)/g, 'substantially')
  proposal = proposal.replace(/\bby\s*\[?\w*\]?\s*%/g, 'substantially')
  proposal = proposal.replace(/\[\s*%\s*]/g, '')
  proposal = proposal.replace(/\(\s*%\s*\)/g, '')
  proposal = proposal.replace(/%\s*during/g, 'during')
  proposal = proposal.replace(/(\w)\s+%\s/g, '$1 — ')
  proposal = proposal.replace(/\s*%\s*$/gm, '')

  // Remove lines that are just placeholders
  proposal = proposal.split('\n').filter(line => {
    const t = line.trim()
    return t.length > 0 && !/^[\s%[\]()]*$/.test(t) && t !== '%'
  }).join('\n')

  // Remove banned phrases
  for (const phrase of BANNED_PHRASES.slice(0, 15)) {
    const re = new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
    proposal = proposal.replace(re, '')
  }

  // Collapse runs of spaces/tabs but keep paragraph breaks.
  proposal = proposal.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim()

  // Sanitize against facts table
  const sanitized = sanitizeDraft(proposal, facts)

  // Humanization pass (§23): only when the draft shows a structural tell.
  // It may change phrasing, structure, rhythm and length — never facts.
  const humanization = checkHumanization(sanitized.text)
  const needsHumanize = !humanization.passed || hasGenericShape(sanitized.text)
  const humanized = needsHumanize
    ? { ...sanitized, text: rewriteToHumanize(sanitized.text, humanization.flaggedTells) }
    : sanitized

  // Deterministic quality gate (the model's self-check is advisory only).
  const profileCtx = {
    claimableText: [...toClaimableText(generationContext), ...facts.map((f) => `${f.label} ${f.value}`)],
    proof: generationContext.rankedProof.map((p) => `${p.title} ${p.claim}`),
    allowedNumbers: [...toAllowedNumbers(generationContext), ...facts.flatMap((f) => (`${f.value}`.match(/\d[\d,.]*\s*(?:%|k|x|\+)?/gi) ?? []).map((n) => n.replace(/\s+/g, '').toLowerCase()))],
  }
  const jobCtx = { title: job.title, description: job.description, skills: job.requiredSkills ?? [], screeningQuestions: askedQuestions }
  const letterGate = evaluateCoverLetter(humanized.text, jobCtx, profileCtx, wordBand)
  const answersGate = evaluateScreeningAnswers(best.questionAnswers ?? [], jobCtx, profileCtx, letterGate.text)
  // Unsupported claims are checked in the proposal AND in every screening
  // answer — an invented price or timeline in an answer is still an invention.
  // The claim gate runs again after humanization: a rewrite may not introduce
  // a fact the profile cannot support.
  const unsupportedClaims = [
    ...findUnsupportedClaims(letterGate.text, generationContext),
    ...(best.questionAnswers ?? []).flatMap((answer) =>
      findUnsupportedClaims(answer.answer, generationContext).map((claim) => `[Screening] ${claim}`),
    ),
  ]
  const blockers = [
    ...letterGate.issues.filter((issue) => issue.severity === 'block').map((issue) => issue.message),
    ...answersGate.issues.filter((issue) => issue.severity === 'block').map((issue) => issue.message),
    ...unsupportedClaims,
  ]
  // Coarse, actionable readiness only — never a 0-100 score for the rep.
  // Substantive warnings also mean "needs review" — a proposal that reads as
  // template output is not sendable, even when no claim is unsafe.
  const reviewWarnings = [
    ...letterGate.issues
      .filter((issue) => issue.severity === 'warn' && ['NO_PROOF', 'PROOF_PARAPHRASED', 'GENERIC_LANGUAGE', 'FORMAL_SIGNOFF', 'PARROTS_JOB', 'TOO_MANY_QUESTIONS'].includes(issue.code))
      .map((issue) => issue.message),
    ...answersGate.issues.filter((issue) => issue.severity === 'warn').map((issue) => issue.message),
  ]
  const readiness = {
    status: blockers.length > 0 || reviewWarnings.length > 0 ? 'needs_review' : 'ready',
    reasons: [...blockers, ...reviewWarnings].slice(0, 6),
  }
  // One private sentence explaining the quality outcome; shared with the reply
  // route and never written into the customer-facing proposal.
  const gateExplanation = summarizeApplicationGate(letterGate, answersGate).explanation
  // The canonical communication gate runs here too, so identity/permission/
  // grounding parity with the LinkedIn draft path does not depend on which
  // generator produced the text.
  const communicationGate = evaluateCommunication({
    text: letterGate.text,
    channel: 'upwork',
    identity: { expectedRecipientName: job.clientName ?? null, expectedCompany: null },
    permission: 'permitted',
    threadStatus: 'VERIFIED',
    priorMessages: [],
    grounding: [job.title ?? '', job.description ?? ''],
  })

  return NextResponse.json({
    draft: {
      text: letterGate.text,
      questionAnswers: answersGate.answers.map((a) => ({ question: a.question, answer: a.answer })),
      selfCheckPassed: best.self_check_passed,
      selfCheckNote: best.self_check_note,
      readiness,
      qualityState: communicationGate,
      explanation: gateExplanation,
      // The job signals the proposal could legitimately reference — shown so
      // the rep can see what the generator had to work with.
      jobSignals: [...new Set([...(job.requiredSkills ?? []), ...(job.tags ?? [])].filter(Boolean))].slice(0, 8),
      matchedProof: matchedProof ? { id: matchedProof.id, projectSummary: `${matchedProof.title}: ${matchedProof.claim}` } : null,
      // Sentences that claim delivery the profile cannot support. The rep must
      // edit these before sending; they are surfaced, not silently shipped.
      unsupportedClaims,
      // The canonical proof actually available to the generator, so the rep
      // can see what the proposal could and could not cite.
      evidenceUsed: generationContext.rankedProof.map((p) => ({
        id: p.id,
        kind: p.kind,
        title: p.title,
        url: p.url,
      })),
      // The approved selection (verified/approved cards, permission-on-file
      // items) with the unapproved items named as dropped.
      approvedPortfolio: {
        items: approvedPortfolio.items.map((item) => ({ id: item.id, kind: item.kind, title: item.title, claim: item.claim, url: item.url })),
        dropped: approvedPortfolio.dropped,
        missingSkills: approvedPortfolio.missingSkills,
      },
      // Canonical links only — never an invented portfolio or case-study URL.
      attachmentsOrLinks: [
        ...(generationContext.profile.profileUrl
          ? [{ id: `profile:${generationContext.profile.id}`, title: 'Profile', url: generationContext.profile.profileUrl }]
          : []),
        ...generationContext.rankedProof
          .filter((p) => p.url)
          .map((p) => ({ id: p.id, title: p.title, url: p.url as string })),
      ],
    },
    generationMode,
    // The profile actually used, so the client can prove
    // displayed == generated == persisted instead of assuming it.
    profileId: profile.id,
    eligibleProfiles: upworkProfiles.map((a) => ({
      profileId: a.profile.id,
      name: assignedProfileName(a),
      channel: 'upwork' as const,
    })),
    profileSuggestion: bestProfileSuggestion ? {
      bestProfileId: bestProfileSuggestion.profileId,
      bestProfileName: bestProfileSuggestion.identityName,
      bestProfileScore: bestProfileSuggestion.matchScore,
      currentProfileScore: currentProfileMatch?.matchScore ?? null,
      reason: bestProfileSuggestion.reason,
    } : null,
    screeningQuestions: askedQuestions,
    screeningQuestionsState: screeningState,
    // Generation speed + the identity actually used, so the workspace can show
    // what happened without guessing from list order.
    latencyMs: Date.now() - startedAt,
    recipient: resolveRecipientIdentity({ contactName: job.clientName }),
    profileSelection: {
      source: pickedProfile.source,
      matchScore: pickedProfile.matchScore,
      selectedProfileId: profile.id,
    },
  })
}

/**
 * Rank profiles for an Upwork job using the profile-match engine.
 * Fetches profile intelligence data and ranks by skill overlap.
 */
export async function rankProfilesForOpportunityForUpwork(
  job: { requiredSkills: string[]; description: string; title?: string | null },
  profiles: Profile[],
  store: Awaited<ReturnType<typeof createScoutStore>>,
): Promise<Array<import('@/lib/profile-match').ProfileMatchResult & { profileId: string; identityName: string }>> {
  const results: Array<import('@/lib/profile-match').ProfileMatchResult & { profileId: string; identityName: string }> = []

  for (const profile of profiles) {
    const proofCards = await store.listProofCards(profile.id)
    // The structured profile knowledge, not just the headline. Scoring from the
    // headline alone gave a profile with rich primary_skills/technologies/proof
    // a 0 match whenever its headline was short or empty (BUG-53).
    const headlineSkills = profile.headline?.split(/[,·|]/).map((s: string) => s.trim()).filter(Boolean) ?? []
    const skills = [
      ...headlineSkills,
      ...(profile.primarySkills ?? []),
      ...(profile.secondarySkills ?? []),
      ...(profile.specialties ?? []),
      ...(profile.serviceCapabilities ?? []),
    ]
    const proofTags = proofCards.flatMap((pc: import('@/lib/domain/types').ProofCard) => pc.tags ?? [])

    const profileData = {
      profileId: profile.id,
      identityName: profile.label ?? profile.displayName ?? 'Profile',
      skills,
      technologies: [...(profile.technologies ?? []), ...proofTags],
      expertise: [...(profile.specialties ?? []), ...(profile.serviceCapabilities ?? [])],
      industries: [...(profile.industries ?? [])],
      allowedClaims: [...(profile.positioning ? [profile.positioning] : []), ...(profile.differentiators ?? [])],
      projects: proofCards.map((pc: import('@/lib/domain/types').ProofCard) => ({
        id: pc.id,
        title: pc.capability,
        description: pc.safeClaim ?? '',
        technologies: pc.tags,
      })),
      reviews: proofCards.filter((pc: import('@/lib/domain/types').ProofCard) => pc.sourceReference).map((pc: import('@/lib/domain/types').ProofCard) => ({
        id: pc.id,
        clientName: pc.sourceReference ?? '',
        rating: 5,
        comment: pc.safeClaim ?? '',
      })),
    }

    const match = rankProfilesForOpportunity(
      {
        opportunityCapabilities: job.requiredSkills ?? [],
        opportunityIndustries: [],
        opportunityType: 'upwork_job',
        roleHint: job.title ?? null,
        sourceText: `${job.title ?? ''}\n${job.description ?? ''}`,
      },
      [{ ...profileData, identityName: profileData.identityName ?? '' }],
    )

    if (match.length > 0) {
      results.push({ ...match[0], profileId: match[0].profileId, identityName: match[0].identityName })
    }
  }

  return results.sort((a, b) => b.matchScore - a.matchScore)
}
