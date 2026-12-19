import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth/current'
import { getAuthContext } from '@/lib/auth/organization'
import { getKnowledgeVersionBlock } from '@/lib/knowledge/service'
import { resolveScreeningQuestions } from '@/lib/upwork/screening-state'
import { createScoutStore } from '@/lib/store'
import { getConversation, conversationContext } from '@/lib/upwork-os/service'
import { generate } from '@/lib/ai/runtime'
import { simpleHash } from '@/lib/ai/cache'
import { injectStyleCard } from '@/lib/style/inject'
import { BANNED_PHRASES, AI_TELL_PHRASES } from '@/lib/writing/engine'
import {
  buildSalesGenerationContext,
  formatConversationBlock,
  formatEvidenceBlock,
  formatProfileBlock,
  formatTargetBlock,
} from '@/lib/generation/sales-context'
import {
  filterAssignedProfilesByChannel,
  listAssignedProfiles,
  listAssignedProfilesForRep,
} from '@/lib/profiles/assigned-profiles'
import { classifyClientMessage } from '@/lib/conversation/intent'
import { resolveRecipientIdentity } from '@/lib/identity/contract'
import { correctRecipientGreeting } from '@/lib/identity/greeting'
import { evaluateCommunication } from '@/lib/relay/message-forge'
import { canActOnUpworkJob } from '@/lib/upwork/scope'

/**
 * POST /api/upwork/jobs/[id]/reply
 * Generate a reply to a client message on Upwork.
 * Body: { clientMessage: string, proposalContext?: string, profileId?: string }
 *
 * The reply is grounded in the same canonical profile evidence as the proposal:
 * the sender profile is the one the cover draft was written for, or an explicit
 * eligible Upwork profile. Without a profile there is no proof to reference.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const startedAt = Date.now()

  let body: { clientMessage?: string; proposalContext?: string; profileId?: string; repId?: string }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 })
  }

  if (!body.clientMessage) {
    return NextResponse.json({ error: 'clientMessage is required.' }, { status: 400 })
  }

  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const store = await createScoutStore()
  const job = await store.getUpworkJob(id)
  if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 })

  const authCtx = await getAuthContext()
  if (!authCtx) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  if (job.organizationId !== authCtx.orgId) {
    return NextResponse.json({ error: 'Job not found' }, { status: 404 })
  }
  // One operational scope decides read AND action authority, so a manager may
  // prepare a reply for a managed teammate while a rep only reaches their own.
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
      actingRepId = repRow.id as string
    } else {
      actingRepId = requestedRepId
    }
  }

  const assigned = actingRepId === authCtx.repId
    ? await listAssignedProfiles()
    : await listAssignedProfilesForRep(authCtx.orgId, actingRepId)
  const upworkProfiles = filterAssignedProfilesByChannel(assigned, 'upwork')

  // The profile the proposal was actually written for is canonical. An explicit
  // profileId must still be one of the acting rep's eligible Upwork profiles.
  const requestedProfileId = typeof body.profileId === 'string' ? body.profileId : null
  const coverSenderProfileId = (job.messages ?? []).find((m) => m.type === 'cover')?.senderProfileId ?? null
  const senderProfile = requestedProfileId
    ? upworkProfiles.find((a) => a.profile.id === requestedProfileId) ?? null
    : upworkProfiles.find((a) => a.profile.id === coverSenderProfileId) ?? upworkProfiles[0] ?? null

  if (requestedProfileId && !senderProfile) {
    return NextResponse.json(
      { error: 'That profile is not assigned to you for Upwork. Select an eligible profile.' },
      { status: 403 },
    )
  }
  if (!senderProfile) {
    return NextResponse.json({ error: 'No Upwork profile is assigned to you.' }, { status: 400 })
  }

  const voiceProfile = await store.getVoiceProfile(senderProfile.profile.id)
  const styleCard = injectStyleCard(voiceProfile?.styleCard)

  const evidence = await store.getProfileEvidence(senderProfile.profile.id)
  const budget = job.budgetMin || job.hourlyRateMin
    ? job.budgetMin
      ? `$${job.budgetMin}–$${job.budgetMax} fixed`
      : `$${job.hourlyRateMin}–$${job.hourlyRateMax}/hr`
    : null
  const knowledge = await getKnowledgeVersionBlock(store.getSupabaseClient(), authCtx.orgId).catch(() => null)
  const generationContext = buildSalesGenerationContext({
    profile: senderProfile.profile,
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
      screeningQuestions: resolveScreeningQuestions(job.screeningQuestionsState, job.screeningQuestions).asked,
      tags: job.tags ?? [],
    },
    conversation: {
      clientMessage: body.clientMessage,
      priorMessages: (job.messages ?? [])
        .filter((m) => m.sentText)
        .map((m) => ({ direction: m.type === 'reply' ? 'inbound' : 'outbound', text: m.sentText as string, sentAt: m.sentAt })),
      alreadySentClaims: (job.messages ?? [])
        .filter((m) => m.type === 'cover' && m.sentText)
        .map((m) => m.sentText as string)
        .slice(0, 2),
      questionsRequiringResponse: extractQuestions(body.clientMessage),
    },
  })

  const systemPrompt = [
    'You are a senior Upwork freelancer who wins interviews and clients.',
    '',
    styleCard ? `SENDER VOICE (mandatory):\n${styleCard}` : '',
    '',
    '## REPLY STRATEGY',
    '',
    'The client sent you a message on Upwork. Reply to move the deal forward.',
    '',
    '### RULES:',
    '- Be specific to THEIR message — reference what they actually said',
    '- Show you understand their problem',
    '- Be warm, professional, concise (50-150 words max)',
    '- NEVER use first-contact openers ("came across your job", "Building AI...")',
    '- NEVER use placeholders like "%" or "[X]%"',
    '- Reference a past project only when it appears in the RELEVANT PROOF block',
    `- No banned phrases: ${BANNED_PHRASES.slice(0, 8).join(', ')}.`,
    `- No AI tells: ${AI_TELL_PHRASES.slice(0, 8).join(', ')}.`,
    '',
    formatProfileBlock(generationContext),
    '',
    formatEvidenceBlock(generationContext),
    '',
    formatTargetBlock(generationContext),
    '',
    formatConversationBlock(generationContext),
    '',
    await conversationMemoryBlock(store, id),
    '',
    body.proposalContext ? `### YOUR ORIGINAL PROPOSAL:\n${body.proposalContext.slice(0, 1200)}` : '',
  ].filter(Boolean).join('\n\n')

  const schema = {
    type: 'object',
    required: ['reply', 'self_check_passed', 'self_check_note'],
    properties: {
      reply: { type: 'string' },
      self_check_passed: { type: 'boolean' },
      self_check_note: { type: 'string' },
    },
  } as const

  // Deterministic client intent: what the latest message actually asks for.
  // Used for the private explanation, never asserted to the client.
  const clientIntent = classifyClientMessage(body.clientMessage)
  const explanation = generationContext.rankedProof.length > 0
    ? `Grounded in ${generationContext.rankedProof.length} ranked proof item(s); latest client intent: ${clientIntent.intent}.`
    : `No canonical proof available for this identity; reply kept to profile-level facts. Latest client intent: ${clientIntent.intent}.`

  try {
    const result = await generate<{ reply: string; self_check_passed: boolean; self_check_note: string }>({
      task: 'FAST_STRUCTURED',
      system: systemPrompt,
      user: 'Write a reply that moves the deal forward. Return JSON: {"reply": "...", "self_check_passed": true/false, "self_check_note": "..."}',
      schema: schema as unknown as Record<string, unknown>,
      maxTokens: 512,
      temperature: 0.6,
      feature: 'reply',
      callSite: 'upwork:reply',
      jobId: id,
      // The client message and description are clipped in the prompt blocks;
      // salt with the full text so a new message cannot reuse the prior reply.
      cacheSalt: simpleHash([
        body.clientMessage ?? '',
        job.description ?? '',
        (job.messages ?? []).map((m) => m.sentText ?? '').join('\n'),
      ].join('\n')),
    })

    let reply = result.data.reply.trim()

    // Clean placeholders
    reply = reply.replace(/\bby\s*%/g, 'significantly')
    reply = reply.replace(/\b%\s*(increase|reduction|improvement)/g, '$1')
    reply = reply.replace(/\[\s*%\s*]/g, '')
    reply = reply.replace(/\(\s*%\s*\)/g, '')

    // Remove banned phrases
    for (const phrase of BANNED_PHRASES.slice(0, 10)) {
      const re = new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
      reply = reply.replace(re, '')
    }

    // Same recipient-identity guard as every other outbound writer: the reply
    // must greet the client, never the sender or a duplicated name.
    reply = correctRecipientGreeting(
      reply,
      resolveRecipientIdentity({ contactName: job.clientName ?? null }),
    ).text

    // One deterministic gate for every generation path. This route has its own
    // prompt, so without this the canonical identity/grounding/permission checks
    // would only run on the LinkedIn draft path.
    const gate = evaluateCommunication({
      text: reply,
      channel: 'reply',
      identity: { expectedRecipientName: job.clientName ?? null, expectedCompany: null },
      permission: 'permitted',
      threadStatus: 'VERIFIED',
      priorMessages: (job.messages ?? [])
        .filter((m) => m.sentText && m.type === 'cover')
        .map((m) => m.sentText as string),
      latestInbound: body.clientMessage,
      grounding: [job.title ?? '', job.description ?? ''],
    })

    return NextResponse.json({
      reply: reply.replace(/\s{2,}/g, ' ').trim(),
      selfCheckPassed: result.data.self_check_passed,
      selfCheckNote: result.data.self_check_note,
      qualityState: gate,
      profileId: senderProfile.profile.id,
      evidenceUsed: generationContext.rankedProof.map((p) => ({ id: p.id, kind: p.kind, title: p.title, url: p.url })),
      // Workspace context: who the client is, what they last asked for, why this
      // reply was written, and how long it took.
      recipient: resolveRecipientIdentity({ contactName: job.clientName }),
      latestIntent: `${clientIntent.intent} (${clientIntent.reason})`,
      explanation,
      latencyMs: Date.now() - startedAt,
    })
  } catch {
    return NextResponse.json(
      {
        error: 'Reply generation failed. Please try again.',
        recoverable: true,
        latestIntent: clientIntent.intent,
        explanation: 'The provider call failed; no reply was produced. Retry is safe.',
        latencyMs: Date.now() - startedAt,
      },
      { status: 500 },
    )
  }
}

function extractQuestions(text: string): string[] {
  return (text.match(/[^?\n]+\?/g) ?? []).map((q) => q.trim()).filter((q) => q.length >= 6).slice(0, 3)
}

/** Approved conversation memory for the reply path; empty when none is stored. */
async function conversationMemoryBlock(
  store: Awaited<ReturnType<typeof createScoutStore>>,
  jobId: string,
): Promise<string> {
  const memory = conversationContext(await getConversation(store, jobId).catch(() => null))
  if (!memory) return ''
  return [
    '## CLIENT CONVERSATION MEMORY (authoritative — do not contradict it)',
    `Relationship state: ${memory.relationshipState}`,
    memory.agreedRequirements.length ? `Agreed requirements: ${memory.agreedRequirements.join('; ')}` : null,
    memory.unresolvedQuestions.length ? `Still unresolved: ${memory.unresolvedQuestions.join('; ')}` : null,
    memory.promises.length ? `Promises already made: ${memory.promises.join('; ')} — never promise these again.` : null,
  ].filter(Boolean).join('\n')
}
