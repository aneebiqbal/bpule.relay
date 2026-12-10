import type { ExtractedLead, OutreachStrategy, SafeFact, MatchedProof, Profile } from '@/lib/domain/types'
import { selectSenderProfile } from '@/lib/workspace/select-sender-profile'
import { computeScore } from '@/lib/score/rubric'
import { canonicalToLegacyScoreResult } from '@/lib/intelligence-v2/orchestrator'
import { streamDraft } from '@/lib/ai/draft-stream'
import type { DraftMessageType } from '@/lib/ai/draft'
import { selectFewShotExamples } from '@/lib/ai/few-shot'
import { embedText } from '@/lib/ai/embed'
import { mergeProofMatches } from '@/lib/ai/proof-match'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { retrieveCommunicationPreferences } from '@/lib/relay/learning'
import { sseStream } from '@/lib/sse/sse'
import { classifyLeadFact } from '@/lib/relay/profile-intelligence'
import { createOutreachStrategy } from '@/lib/relay/outreach-strategy'
import {
  analyzeReply,
  buildReplyStrategy,
  buildConversationContext,
  buildDeterministicConversationSummary,
  getNextStage,
  objectiveFromThread,
} from '@/lib/relay/conversation-engine'
import { determineFollowup, buildFollowupPrompt } from '@/lib/relay/followup-engine'
import { resolveConversationIntent } from '@/lib/conversation/intent'
import {
  applyRevenueStrategyToOutreach,
  buildRevenueStrategy,
  shouldSuppressDraft,
  sourceFromLead,
} from '@/lib/relay/revenue-strategy'
import { factsFromCanonical } from '@/lib/relay/routing-context'
import { buildSalesGenerationContext } from '@/lib/generation/sales-context'
import { getKnowledgeVersionBlock, listPublishedProducts } from '@/lib/knowledge/service'
import { partitionTrustedMessages, contactPermission } from '@/components/leads/draft-gating'
import {
  COMMERCIAL_OBJECTIVE_LABEL,
  isSilentObjective,
  type CommercialObjective,
  type CommunicationMode,
} from '@/lib/sales/relationship-intelligence'
import {
  formatTranscriptContextForDraft,
  readTranscriptContext,
} from '@/lib/relay/transcript-context'

export const maxDuration = 120

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  let body: { type?: string; profileId?: string; proofId?: string; replyToMessageId?: string; replyText?: string; generationMode?: 'standard' | 'premium'; forceGenerate?: boolean; objective?: string; mode?: string; productId?: string }
  try {
    body = await request.json()
  } catch {
    body = {}
  }
  const type = body.type ?? 'dm'
  const profileId = body.profileId ?? null
  const proofId = body.proofId ?? null
  const generationMode = body.generationMode === 'premium' ? 'premium' : 'standard'
  // Rep-selected objective/mode. Unknown values are ignored, never guessed.
  const requestedObjective = typeof body.objective === 'string' && body.objective in COMMERCIAL_OBJECTIVE_LABEL
    ? body.objective as CommercialObjective
    : null
  const requestedMode: CommunicationMode = body.mode === 'personal' || body.mode === 'commercial' ? body.mode : 'auto'

  if (!['dm', 'connection', 'upwork', 'followup', 'reply'].includes(type)) {
    return new Response(JSON.stringify({ error: 'Unknown message type.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  if (type === 'reply' && !body.replyToMessageId && !body.replyText?.trim()) {
    return new Response(
      JSON.stringify({ error: 'Reply drafting requires replyToMessageId or replyText.' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    )
  }

  let store
  try {
    store = await createScoutStore()
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: 'Not signed in.',
      }),
      { status: 401, headers: { 'Content-Type': 'application/json' } },
    )
  }

  const detail = await store.getLead(id)
  if (!detail) {
    return new Response(JSON.stringify({ error: 'Lead not found.' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  // Rep-supplied transcript/document context. Read once; injected below as
  // labelled context only (never safeFacts/matchedProof/approved evidence).
  const storedTranscriptContext = readTranscriptContext(detail)
  // BUG-15: Allow draft generation on locked leads. Drafts don't modify data;
  // the actual send action goes through /contact which handles locking.

  // Only verified inbound turns are conversation history. Unverified/dismissed
  // replies never reach the generator, on any path (reply, DM, follow-up).
  const trustedMessages = partitionTrustedMessages(detail.messages ?? []).trusted

  // Hard permission authority: an explicit opt-out, a do-not-contact status or a
  // closed lead can never be drafted, even with a human force-generate request.
  const permission = contactPermission(detail)
  if (!permission.allowed) {
    return sseStream(async (emit) => {
      emit({ type: 'status', message: permission.reason ?? 'Outreach is blocked for this lead.' })
      emit({
        type: 'generation_block',
        block: { kind: 'permission_sending', actionable: false, reason: permission.reason ?? 'Outreach is blocked for this lead.' },
        leadId: detail.id,
      })
    })
  }

  const rulebook = await store.getRulebook()

  // Marketing mode: resolve the selected product against the published catalog
  // only. An unknown/unpublished id yields no product and therefore no pitch.
  let selectedProduct: {
    id: string; name: string; description: string; approvedClaims: string[]; prohibitedClaims: string[]
  } | null = null
  if (typeof body.productId === 'string' && body.productId) {
    try {
      const products = await listPublishedProducts(store.getSupabaseClient(), store.organizationId)
      const found = products.find((p) => p.id === body.productId)
      if (found) {
        selectedProduct = {
          id: found.id,
          name: found.name,
          description: found.description,
          approvedClaims: found.approvedClaims,
          prohibitedClaims: found.prohibitedClaims,
        }
      }
    } catch {
      // A product catalog failure must never block drafting; it just means no pitch.
    }
  }

  return sseStream(async (emit) => {
    const [facts, plays, profiles, fewShotPool] = await Promise.all([
      store.listFacts(),
      store.listPlays(),
      store.listMyWorkableProfiles(),
      store.listFewShotWins(50),
    ])

    const leadRevenueIdentityId = detail.revenueIdentityId ?? null
    // Priority: explicit param → lead's stored sender_profile_id → revenue
    // identity match → first profile. The workspace identity is a fallback
    // only; it never replaces the sender stored on the lead (REL-QA-015).
    const selection = selectSenderProfile(
      profiles as Array<Profile & { revenueIdentityId?: string | null }>,
      { senderProfileId: detail.senderProfileId, revenueIdentityId: leadRevenueIdentityId },
      profileId,
    )
    const selectedProfile = selection.profile
    if (selection.crossWorkspace) {
      emit({ type: 'status', message: 'Warning: selected profile belongs to a different Revenue Identity than this lead.' })
    }

    const profile = selectedProfile
    const voiceProfile = await store.getVoiceProfile(profile?.id)

    const extracted: ExtractedLead = {
      name: detail.contactName,
      title: detail.contactTitle,
      titleRaw: detail.titleRaw ?? detail.contactTitle,
      company: detail.company,
      url: detail.url,
      locationRaw: detail.locationRaw ?? null,
      roleCategory: detail.roleCategory ?? undefined,
      marketRegion: detail.marketRegion ?? undefined,
      extractionConfidence: detail.extractionConfidence ?? undefined,
      confidenceNotes:
        ((detail.extractionProfile as { confidenceNotes?: string[] } | null)
          ?.confidenceNotes as string[] | undefined) ?? [],
      signalType: detail.signalType ?? 7,
      signalEvidence: detail.signalEvidence ?? '',
      verbatimQuote: detail.verbatimQuote,
      tags: detail.tags ?? [],
    }

    // Canonical Intelligence V2 is the source of truth once a lead has been
    // scored through it — see canonicalToLegacyScoreResult() for why we never
    // recompute a second, independent score here.
    const score = canonicalToLegacyScoreResult(detail)
      ?? computeScore(extracted, rulebook!, detail.rawInput ? { sourceText: detail.rawInput } : {})

    const tagMatches = await store.matchProofItems(detail.tags ?? [], 8, profile?.id ?? null)
    let matched = tagMatches

    if (proofId) {
      const explicit = matched.find((p) => p.id === proofId) ?? null
      if (explicit) matched = [explicit, ...matched.filter((p) => p.id !== proofId)]
    }
    if (matched.length > 0) emit({ type: 'proof', items: matched })

    const embedTextPromise = embedText(
      `${detail.company} ${detail.signalEvidence ?? ''} ${Array.isArray(detail.tags) ? detail.tags.join(' ') : ''}`,
    ).then(async (leadEmbedding) => {
      const semanticMatches = await store.matchProofItemsByEmbedding(leadEmbedding, 8, profile?.id ?? null)
      const merged = mergeProofMatches(semanticMatches, tagMatches, 8)
      emit({ type: 'proof', items: merged })
    }).catch(() => {})

    const fewShotSelection = selectFewShotExamples(fewShotPool, { leadId: detail.id, lead: detail, extracted, score, type: type as DraftMessageType, styleCard: voiceProfile?.styleCard ?? null, facts, plays, history: detail.messages, profile, matchedProof: matched[0] ?? null }, plays)

    let strategy: OutreachStrategy | null = null
    let draftObjective: CommercialObjective | null = null
    let safeFacts: SafeFact[] = []
    let generationContext: ReturnType<typeof buildSalesGenerationContext> | null = null
    let matchedProofCards: MatchedProof[] = []
    let conversationContext: string | null = null
    let replyStrategy: ReturnType<typeof buildReplyStrategy> | null = null

    if (profile) {
      // Canonical profile evidence — the same builder every generation path
      // reads. Previously this built profile intelligence with no proof items
      // and then discarded it, so the draft never saw a single proof card.
      const evidence = await store.getProfileEvidence(profile.id)
      const knowledge = await getKnowledgeVersionBlock(store.getSupabaseClient(), store.organizationId).catch(() => null)
      generationContext = buildSalesGenerationContext({
        profile,
        evidence,
        knowledge,
        voice: voiceProfile?.styleCard ?? null,
        channel: type === 'upwork' ? 'upwork' : 'linkedin',
        target: {
          channel: type === 'upwork' ? 'upwork' : 'linkedin',
          company: detail.company,
          contactName: detail.contactName,
          contactTitle: detail.contactTitle,
          signalEvidence: detail.signalEvidence ?? '',
          tags: detail.tags ?? [],
          title: detail.contactTitle ?? null,
        },
        conversation: {
          priorMessages: trustedMessages
            .filter((m) => m.sentText)
            .map((m) => ({ direction: m.direction === 'inbound' ? 'inbound' : 'outbound', text: m.sentText as string, sentAt: m.sentAt })),
          alreadySentClaims: trustedMessages
            .filter((m) => m.sentText)
            .map((m) => m.sentText as string)
            .slice(0, 2),
          questionsRequiringResponse: type === 'reply'
            ? ((body.replyText?.match(/[^?\n]+\?/g) ?? []).map((q) => q.trim()).filter((q) => q.length >= 6).slice(0, 3))
            : [],
        },
      })
      safeFacts = [classifyLeadFact(detail.signalEvidence ?? '', detail.signalEvidence ?? '', detail.signalType ?? null)]
      // The strategy engine still reads proof cards; feed it the canonical
      // ranked set so a strong, relevant card can select the proof-led mode.
      const rankedCards = generationContext
      matchedProofCards = rankedCards
        ? rankedCards.evidence.proofCards
            .filter((card) => rankedCards.rankedProof.some((p) => p.id === card.id))
            .map((card) => {
              const ranked = rankedCards.rankedProof.find((p) => p.id === card.id)
              return {
                proofCard: card,
                relevanceScore: ranked?.relevanceScore ?? 0,
                matchingTags: ranked?.matchingTags ?? [],
                safeClaim: card.safeClaim,
              }
            })
        : []

      if (type === 'followup') {
        const followup = determineFollowup({
          lead: detail,
          priorMessages: trustedMessages,
          conversationStage: detail.status,
          senderProfileId: profile.id,
          followupCount: detail.followupCount ?? 0,
          lastSentAt: detail.messages.filter((m) => m.sentAt).sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? '')).at(-1)?.sentAt ?? null,
          lastReplyAt: null,
        })
        if (!followup.shouldFollowUp) {
          emit({ type: 'error', message: followup.waitReason ?? followup.reason })
          return
        }
        conversationContext = buildFollowupPrompt({
          lead: detail,
          priorMessages: trustedMessages,
          conversationStage: detail.status,
          senderProfileId: profile.id,
          followupCount: detail.followupCount ?? 0,
          lastSentAt: detail.messages.filter((m) => m.sentAt).at(-1)?.sentAt ?? null,
          lastReplyAt: null,
        }, followup)
      }

      const alreadyShared = trustedMessages
        .filter((m) => m.sentText)
        .map((m) => m.sentText as string)

      let replyKnowledge: ReturnType<typeof analyzeReply>['knowledge'] | null = null
      if (type === 'reply') {
        let prospectReplyMsg = body.replyToMessageId && body.replyToMessageId !== 'manual'
          ? detail.messages.find((m) => m.id === body.replyToMessageId) ?? null
          : null
        let prospectReply = body.replyText?.trim() || prospectReplyMsg?.sentText || prospectReplyMsg?.draftText || ''
        // Fallback: if no explicit reply text, use the latest inbound message
        if (!prospectReply) {
          const latestInbound = trustedMessages
            .filter((m) => m.direction === 'inbound' && m.sentText)
            .sort((a, b) => (b.sentAt ?? '').localeCompare(a.sentAt ?? ''))[0]
          if (latestInbound) {
            prospectReply = latestInbound.sentText || ''
            prospectReplyMsg = latestInbound  // ensure priorMessages filter works
          }
        }

        if (prospectReply) {
          // A pasted reply (no stored message) is the newest turn, so every
          // stored message is prior context — '' as the bound hid them all.
          const priorMessages = trustedMessages.filter((m) => m.sentAt && m.sentAt < (prospectReplyMsg?.sentAt ?? new Date().toISOString()))
          const convStage = detail.status === 'followed_up' ? 'contacted' : detail.status === 'new' ? 'new' : detail.status === 'contacted' ? 'contacted' : detail.status === 'replied' ? 'replied' : detail.status === 'no' ? 'lost' : detail.status === 'dead' ? 'lost' : 'contacted'
          const replyAnalysis = analyzeReply(prospectReply, {
            leadId: detail.id,
            leadCompany: detail.company,
            contactName: detail.contactName,
            replyText: prospectReply,
            priorMessages,
            conversationStage: convStage,
            senderProfileId: profile.id,
          })
          // The rich analysis already reads the trusted thread: a decline,
          // deferral or opt-out is sticky and decides the objective. No manual
          // downgrade here — analyzeReply owns that meaning.
          replyKnowledge = replyAnalysis.knowledge
          replyStrategy = buildReplyStrategy(replyAnalysis, {
            leadId: detail.id,
            leadCompany: detail.company,
            contactName: detail.contactName,
            replyText: prospectReply,
            priorMessages,
            conversationStage: convStage,
            senderProfileId: profile.id,
          }, null)
          const replyContext = buildConversationContext({
            leadId: detail.id,
            leadCompany: detail.company,
            contactName: detail.contactName,
            replyText: prospectReply,
            priorMessages,
            conversationStage: convStage,
            senderProfileId: profile.id,
          }, replyAnalysis)
          conversationContext = [
            `## Reply Strategy`,
            ``,
            `**Job:** ${replyStrategy.messageJob}`,
            `**Move:** ${replyStrategy.nextMove}`,
            `**Goal:** ${replyStrategy.goal}`,
            `**Approach:** ${replyStrategy.approach}`,
            `**Tone:** ${replyStrategy.tone}`,
            `**CTA:** ${replyStrategy.ctaStrategy}`,
            ``,
            replyContext,
          ].join('\n')
          try {
            await store.upsertConversationState({
              leadId: detail.id,
              stage: getNextStage(convStage, replyAnalysis),
              lastStrategy: replyStrategy.messageJob,
              lastAngle: replyAnalysis.intents[0] ?? replyAnalysis.intent,
              lastCta: replyStrategy.ctaStrategy,
              commercialState: replyAnalysis.knowledge as unknown as Record<string, unknown>,
            })
            await store.emitRelayEvent({
              eventType: 'REPLY_PREPARED',
              entityType: 'lead',
              entityId: detail.id,
              actorType: 'system',
              payload: {
                intent: replyAnalysis.intent,
                intents: replyAnalysis.intents,
                objective: replyAnalysis.objective,
                messageJob: replyStrategy.messageJob,
                nextMove: replyStrategy.nextMove,
                newFacts: replyAnalysis.knowledge.newFacts,
              },
              source: 'app',
              sourceEventId: `reply_prepared:${detail.id}:${Date.now()}`,
            })
          } catch {
            // Non-fatal
          }
        } else {
          const priorMessages = trustedMessages.filter((m) => m.sentText)
          const convStage = detail.status === 'followed_up' ? 'contacted' : detail.status === 'new' ? 'new' : detail.status === 'contacted' ? 'contacted' : detail.status === 'replied' ? 'replied' : detail.status === 'no' ? 'lost' : detail.status === 'dead' ? 'lost' : 'contacted'
          const summary = buildDeterministicConversationSummary({
            leadId: detail.id,
            leadCompany: detail.company,
            contactName: detail.contactName,
            replyText: '',
            priorMessages,
            conversationStage: convStage,
            senderProfileId: profile.id,
          })
          conversationContext = [
            '## Deterministic conversation summary (pre-generation)',
            summary,
            '',
            'Write a helpful, direct reply to the prospect. Answer any open question first. Do not repeat bio/proof facts already sent unless they asked again.',
          ].join('\n')
        }
      }

      // Follow-ups/re-opened leads have no single reply to analyze; read the
      // same trusted thread so a prior decline/opt-out/deferral still decides.
      const threadObjective = objectiveFromThread(resolveConversationIntent(
        trustedMessages
          .filter((m) => m.direction === 'inbound' && m.sentText?.trim() && m.sentAt)
          .sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''))
          .map((m) => m.sentText as string),
      ))

      // A decline, deferral, opt-out, suppression or closure is authoritative:
      // a rep-selected objective/mode never overrides it. Opted-out and closed
      // leads never reach this stream (contactPermission above) — this is the
      // second gate for a decline/deferral that is still open enough to draft.
      const derivedObjective = replyKnowledge?.objective ?? threadObjective
      draftObjective = isSilentObjective(derivedObjective)
        ? derivedObjective
        : (requestedObjective ?? derivedObjective)

      const revenue = buildRevenueStrategy(sourceFromLead(detail, extracted, {
        facts: factsFromCanonical(detail.canonicalIntelligence),
        channel: type === 'followup' ? 'followup' : type === 'connection' ? 'connection' : type === 'reply' ? 'reply' : type === 'upwork' ? 'upwork' : 'dm',
        relationshipStage: type === 'followup' ? 'followup' : type === 'reply' ? 'reply' : 'first_touch',
        alreadyShared,
        conversation: replyKnowledge,
        priorFollowupCount: detail.status === 'followed_up' ? 1 : 0,
        connectionAccepted: Boolean(detail.connectionAcceptedAt),
      }), {
        // The effective objective: a silent thread objective wins, otherwise
        // the rep's selection, otherwise the derived one. Absent on a cold
        // contact → deterministic selection inside buildRevenueStrategy.
        objective: draftObjective,
      })

      if (shouldSuppressDraft(revenue, body.forceGenerate === true)) {
        // Never paper over a silence decision. Surface the outcome and stop —
        // the composer renders the closure/no-action state instead of a draft.
        const reason = revenue.contact.noMessageReason ?? 'No message recommended for this lead.'
        emit({ type: 'status', message: reason })
        emit({
          type: 'generation_block',
          block: {
            kind: 'no_action',
            actionable: false,
            reason,
            objective: revenue.objective,
          },
          leadId: detail.id,
        })
        return
      }

      strategy = applyRevenueStrategyToOutreach(
        createOutreachStrategy({
          leadCompany: detail.company,
          contactName: detail.contactName,
          contactTitle: detail.contactTitle,
          signalType: detail.signalType ?? null,
          signalEvidence: detail.signalEvidence ?? '',
          verbatimQuote: detail.verbatimQuote,
          tags: detail.tags ?? [],
          safeFacts,
          senderProfile: profile,
          matchedProof: matchedProofCards,
          channel: type === 'upwork' ? 'upwork' : type === 'connection' ? 'connection' : 'dm',
          relationshipStage: type === 'followup' ? 'followup' : type === 'reply' ? 'reply' : 'first_touch',
          objective: revenue.objective,
        }),
        revenue,
      )
      if (type !== 'reply') {
        try {
          await store.emitRelayEvent({
            eventType: type === 'followup' ? 'FOLLOWUP_PREPARED' : 'OUTREACH_PREPARED',
            entityType: 'lead',
            entityId: detail.id,
            actorType: 'system',
            payload: {
              type,
              messageJob: revenue.messageJob,
              contactAction: revenue.contact.action,
              fit: revenue.assessment.fit,
              intent: revenue.assessment.intent,
            },
            source: 'app',
            sourceEventId: `${type}_prepared:${detail.id}:${Date.now()}`,
          })
        } catch {
          // Non-fatal
        }
      }
    }

    // User-provided context is injected as a clearly-labelled block so the
    // writer treats it as background, never as a verified claim. It is appended
    // after the thread context so a reply still leads with the client's words.
    const userContextBlock = formatTranscriptContextForDraft(storedTranscriptContext)
    if (userContextBlock) {
      conversationContext = conversationContext
        ? `${conversationContext}\n\n${userContextBlock}`
        : userContextBlock
    }

    // The revenue contact is authoritative here: a reply that decided on a
    // silence objective never reaches this point (shouldSuppressDraft above).
    const draftStrategy: OutreachStrategy | null = strategy

    // Advisory learned preferences, scoped to this profile/channel/objective.
    // Bounded and ACTIVE-only inside the learning service; never a bypass for
    // the permission, suppression, grounding or identity gates.
    const auth = await getAuthContext()
    const learnedPreferences = auth
      ? await retrieveCommunicationPreferences(store.getSupabaseClient(), auth, {
          profileId: profile?.id ?? null,
          channel: type === 'upwork' ? 'upwork' : 'linkedin',
          objective: draftObjective ?? null,
        })
      : []

    const draftStarted = Date.now()
    let draftResult: Awaited<ReturnType<typeof streamDraft>>
    try {
      draftResult = await streamDraft(
        {
          leadId: detail.id,
          lead: detail,
          extracted,
          score,
          type: type as DraftMessageType,
          styleCard: voiceProfile?.styleCard ?? null,
          facts,
          plays,
          history: trustedMessages,
          profile,
          matchedProof: matched[0] ?? null,
          fewShotExamples: fewShotSelection.examples.map((e) => ({
            company: e.company,
            signalEvidence: e.signalEvidence ?? '',
            sentText: e.sentText,
          })),
          strategy: draftStrategy,
          // Passed through for the writer's context; 'automatic'/null lets the
          // server-derived strategy stand. Marketing mode alone never injects
          // a product pitch — product selection is a separate surface.
          objective: draftObjective,
          communicationMode: requestedMode,
          forceGenerate: body.forceGenerate === true,
          selectedProduct,
          safeFacts,
          generationContext: generationContext ?? undefined,
          conversationContext: conversationContext ?? undefined,
          // Type-only DraftInput field (see transcript-context.ts): records the
          // stored excerpt on the generation input without making it evidence.
          userContext: storedTranscriptContext,
          // Advisory learned preferences (ACTIVE, bounded) from approved feedback.
          learnedPreferences,
        },
        emit,
        matched[0] ?? null,
        profile ?? null,
        generationMode,
      )
    } catch (draftErr) {
      const message = draftErr instanceof Error ? draftErr.message : 'Drafting failed.'
      if (/STRATEGY_REQUIRED/i.test(message)) {
        emit({
          type: 'error',
          message: 'No message recommended for this prospect. Silence is the correct result.',
        })
        return
      }
      throw draftErr
    }

    // Do NOT persist a draft row — the generated text lives only in the
    // component state until the user explicitly logs it as sent via /contact.
    // Saving drafts pollutes the timeline (shows "Draft" entries) and breaks
    // the state machine (latestMessage filters by sentText, ignoring drafts).
    if (profile) {
      try {
        await store.updateLeadSenderProfile(detail.id, profile.id)
      } catch {
        // Non-fatal
      }
      if (leadRevenueIdentityId) {
        try {
          await store.updateLeadRevenueIdentity(detail.id, leadRevenueIdentityId)
        } catch {
          // Non-fatal
        }
      }
    }

    const draftLatencyMs = Date.now() - draftStarted
    for (const call of draftResult.callLog) {
      try {
        await store.logExtractionRun({
          task: 'draft',
          success: true,
          latencyMs: draftLatencyMs,
          model: call.host,
          costTier: call.costTier,
          host: call.host,
          costUsd: call.estimatedCostUsd,
        })
      } catch {
        // Metrics logging must never break drafting.
      }
    }
  })
}
