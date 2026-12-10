/**
 * V14.2 recovered-opportunity dossiers — curated, sanitized, pure.
 *
 * The six recovered opportunities from the V14.1 production snapshot, prepared
 * for internal BD use. Everything a dossier claims about a person is either
 * their own words (paraphrased) or an approved company capability from
 * `src/lib/sales/company-knowledge.ts`; no revenue, portfolio or savings are
 * asserted. People are initials; companies and lead UUIDs are kept so the
 * dossiers stay actionable. No raw names, message bodies, emails or phone
 * numbers.
 *
 * `buildV142Dossiers` attaches the canonical recovery signal/evidence from
 * `recovery.ts`, so a curated dossier can never drift from the projection the
 * BD actually sees. No I/O, no AI, no database.
 */
import {
  buildRecoveryQueue,
  type RecoveryLead,
  type RecoveryMessage,
} from './recovery'

export type DossierRelationship = 'talent' | 'partnership' | 'channel' | 'opportunity'

export interface V142Dossier {
  leadId: string
  initials: string
  company: string
  relationship: DossierRelationship
  relationshipDetail: string
  channel: 'email' | 'whatsapp' | null
  /** Verified public context only; never a substitute for the prospect's words. */
  publicContext: string | null
  currentContext: string
  theirWords: readonly string[]
  needs: readonly string[]
  /** Approved capability ids from `COMPANY_CAPABILITIES`. */
  capabilities: readonly string[]
  missing: readonly string[]
  action: string
  draft: string | null
  success: string
  risks: readonly string[]
}

export interface V142DossierInput {
  leads: RecoveryLead[]
  messages: RecoveryMessage[]
  now?: string
}

export type V142DossierRow = V142Dossier & {
  signal: string | null
  urgency: string | null
  relevance: string | null
  permission: string | null
  evidenceMessageId: string | null
  ownerRepSuffix: string | null
}

/** The six recovered opportunities, in priority order (SonicVox, AI-cost, OneQ first). */
export const V142_LEAD_IDS: readonly string[] = [
  '8ac22688-e4cc-44e9-b881-8248d83a9532', // K.W. — SonicVox
  'f8e32136-f5e4-4764-8582-8d0dbe6a7beb', // T.R. — Stealth / Axiom
  '28803085-b63a-4a41-9a2f-a58e8ade80b6', // M.M.H. — OneQ
  'f714ba0e-4214-47c0-928a-8ec998e94de8', // A.F. — 868SOLUTIONSEXPO
  'b0e6834c-3f18-45ed-8522-08f88fb38a52', // A.P. — KostWire
  '479a5b28-7e1b-4a5d-98e1-b1870d35be80', // L.L. — Growcom / Stackworx
]

export const V142_DOSSIERS: readonly V142Dossier[] = [
  {
    leadId: '8ac22688-e4cc-44e9-b881-8248d83a9532',
    initials: 'K.W.',
    company: 'SonicVox (WP Global Syndicate LLC)',
    relationship: 'talent',
    relationshipDetail:
      'Deferred hire. Not a purchasing opportunity: he hired two senior full-stack AI engineer contractors and requires individual independent contractors only (no agencies or subcontracted teams).',
    channel: 'email',
    publicContext:
      'SonicVox is a cloud AI speech, voice-cloning and multilingual translation platform (sonicvox.ai); public context only.',
    currentContext:
      'The rep applied for both contractor roles. K.W. filled both, said he may add another developer later, asked the rep’s monthly rate and whether the rep was working another project, then closed with “not for a while … down the road a while.” The rep replied politely on LinkedIn; K.W. had asked for personal email. Last message is the rep’s, so the thread is waiting on K.W.',
    theirWords: [
      '“Don’t use LinkedIn email reply. Reply through your personal email.”',
      '“I filled both positions but may be adding another dev later. What’s your monthly salary rate? Are you working another project?”',
      '“Not for a while. I have two devs already … So, we can consider but down the road a while.”',
      'Hiring post: two senior full-stack AI engineers, independent contractors only; Qwen fine-tuning, Vertex AI, AWS/GPU, Stripe/Zoho/Strapi/PostgreSQL.',
    ],
    needs: [
      'Nothing today. A possible third developer hire “down the road”, for a role that requires hands-on Qwen training/fine-tuning and production platform work.',
      'Contractors only — no agencies, staffing firms or subcontracted teams.',
    ],
    capabilities: ['custom_software'],
    missing: [
      'Which role the future hire is for (platform operations vs new AI development).',
      'Timeline — “down the road a while” is not a date.',
      'Whether an individual independent contractor (the rep) is acceptable, or only a company.',
      'Whether the stated Qwen fine-tuning requirement is a hard filter; the rep has said they have not done it directly.',
      'Whether the rep’s quoted rate is inside K.W.’s benchmark (he cited $2K at half-time for his current devs).',
    ],
    action:
      'Send one short, non-sales keep-warm note on personal email (the channel he asked for): confirm the rep is available as an individual independent contractor, state the stack honestly (including no Qwen fine-tuning), and ask to be kept in mind for the third role. No pitch, no call request. Set a reminder to re-check in 6–8 weeks.',
    draft:
      'Hi <prospect first name>,\n\nThanks for the honest update — no problem at all. Leaving the door open: I’m an individual independent contractor (not an agency), working with Next.js/React/TypeScript, PostgreSQL, Stripe and AWS. I haven’t done Qwen fine-tuning directly, so I’d likely fit a platform or build role better than the model-training one.\n\nIf the third role leans toward building or platform work, I’d be glad to be considered. No rush — just keep me in mind.\n\n<rep first name>',
    success:
      'The relationship is recorded as talent/deferred (not a deal), the channel is correct (personal email), and either K.W. confirms a timeline for the third role or the rep is booked for a future contracting conversation. No revenue is assumed.',
    risks: [
      'Fit gap: the rep has not done Qwen fine-tuning, which the hiring post lists as required.',
      'Fit gap: SonicVox requires an individual contractor; Breakthrough Pulse is a company, so only the rep’s individual practice fits.',
      'Do not pitch services or propose a call — he closed the hiring loop.',
    ],
  },
  {
    leadId: 'f8e32136-f5e4-4764-8582-8d0dbe6a7beb',
    initials: 'T.R.',
    company: 'Stealth Startup (codeandcastles.com / Axiom)',
    relationship: 'opportunity',
    relationshipDetail:
      'Stated problem, unqualified. He has not asked to buy anything; he answered a question about his challenge. Treat as a needs assessment, not a deal.',
    channel: null,
    publicContext:
      'Axiom is a platform where businesses compose apps from prefabs and blueprints instead of generated code; preview at codeandcastles.com/axiom. Public context only.',
    currentContext:
      'The rep asked what he is building and whether he is solo. T.R. described Axiom, then said he is completely solo and his biggest challenge is keeping AI usage cost down. The rep’s last message asked where the cost goes (coding side vs in-platform agents); it is unanswered. Waiting on T.R.',
    theirWords: [
      '“I’m building a platform for businesses to build, grow, and run their business. Instead of using AI to generate messy code, my users can compose apps with prefabs and blueprints …”',
      '“It’s completely solo plus Gemini and Claude. I put a couple of weeks into documenting the architecture, software design, features and roadmap; my biggest challenge is keeping the AI usage cost down.”',
    ],
    needs: [
      'To understand and control his AI usage cost — the only need he has stated.',
      'Whether he wants help buying/building anything is unknown; he has not asked.',
    ],
    capabilities: ['custom_software'],
    missing: [
      'What the AI spend consists of: his own development usage (Gemini/Claude) vs model inference served to his users.',
      'Monthly amount and whether it is a build problem or a platform unit-economics problem.',
      'Budget, timeline and whether he is hiring/building or buying.',
      'What he has already tried.',
    ],
    action:
      'Send a short evidence-backed assessment and propose a 20-minute call — no pitch. The assessment asks where the spend sits and what he has already tried; it does not promise savings. Record the outcome.',
    draft:
      'Hi <prospect first name>,\n\nThanks for the honest answer. For a solo build the cost usually sits in one of two places: (1) your own iteration usage in Gemini and Claude, or (2) model inference your platform serves to users as it grows. They’re different problems — the first is tooling and workflow, the second is unit economics (model choice, caching, routing, rate limits).\n\nI’m not going to guess your numbers. If useful, I can do a short, focused review of where the spend goes and where the levers usually are — no proposal, no obligation. Would a 20-minute call next week be worth it?\n\n<rep first name>',
    success:
      'T.R. answers where the cost goes and agrees to a call (or declines). Either way an outcome is recorded and a concrete next step (a cost review scope) is agreed or the lead is marked not-now. No savings are claimed.',
    risks: [
      'He may be commiserating rather than buying; do not push.',
      'No approved Breakthrough Pulse capability claims AI-cost reduction — the approved capabilities are custom software, product operations tooling and creator tooling. Relay’s internal AI-cost metering is not a customer-facing claim.',
      'The rep’s prior message said “I’ve dealt with this on a couple of projects”; do not repeat unverified portfolio claims.',
    ],
  },
  {
    leadId: '28803085-b63a-4a41-9a2f-a58e8ade80b6',
    initials: 'M.M.H.',
    company: 'OneQ',
    relationship: 'partnership',
    relationshipDetail:
      'Referral channel. OneQ is a peer AI-software vendor; the exchange is an intro swap, not a purchase. Do not treat as a purchasing opportunity.',
    channel: null,
    publicContext:
      'OneQ’s own positioning is “we turn your costliest business problem into shipped AI software, priced in one meeting.” From the prospect’s profile; not independently verified.',
    currentContext:
      'The rep answered honestly that they are not a team lead shipping code but a development partner. M.M.H. offered to swap intros and named his ideal referral. The rep replied on 12-07 that they had no clients to refer yet but would keep him in mind. Waiting on M.M.H.',
    theirWords: [
      '“…we turn a company’s costliest process into working AI software, so I’m curious what clients actually ask you to automate. Since you’re on the build side too, want to swap intros? A good one for us is a founder with a costly process and nothing built yet.”',
    ],
    needs: [
      'An introduction to a founder with a costly process and nothing built yet.',
      'An answer to what clients ask the rep to automate (already answered).',
    ],
    capabilities: ['custom_software'],
    missing: [
      'Whether OneQ wants a standing referral partnership or a one-off intro.',
      'Geographies, industries and deal size they target.',
      'Whether referring Breakthrough Pulse clients to OneQ creates a conflict (they sell the same category of work).',
      'Whether anyone in the current network genuinely fits “costly process, nothing built yet”.',
    ],
    action:
      'Keep the referral channel warm with one concrete reply: reaffirm the intro swap, confirm the profile that would be useful, and make an intro only when a genuine fit exists. Do not manufacture a referral. Record OneQ as a partnership/channel, not a lead.',
    draft:
      'Hi <prospect first name>,\n\nFair enough — let’s keep the swap standing. The profile that would be useful to me is a founder with a costly, manual process and nothing built yet; I’ll do the same for you on the build side.\n\nIf anyone in my network fits, I’ll make the intro.\n\n<rep first name>',
    success:
      'One qualified intro is made in either direction within ~30 days, or M.M.H. confirms the standing swap and the profile. The relationship is recorded as partnership/channel; no revenue is assumed.',
    risks: [
      'OneQ sells the same category of work, so client referrals could conflict with Breakthrough Pulse’s own offering.',
      'The rep already declined once; a second message must stay low-pressure or the channel closes.',
      'Do not invent a candidate to look productive.',
    ],
  },
  {
    leadId: 'f714ba0e-4214-47c0-928a-8ec998e94de8',
    initials: 'A.F.',
    company: '868SOLUTIONSEXPO (Sfax, Tunisia)',
    relationship: 'opportunity',
    relationshipDetail:
      'Unqualified. He answered a scoping question with one word (“Integration”) and the rep has not replied in three days. Not yet a request.',
    channel: null,
    publicContext:
      '868SOLUTIONSEXPO describes itself as smart security systems and AI surveillance, B2B, Africa & MENA. From the prospect’s profile; not independently verified.',
    currentContext:
      'The rep asked whether his current work is custom development or integration of existing platforms. A.F. answered “Integration”. No reply has been sent since 12-08. Waiting on the rep — this is the one genuinely unanswered inbound of the six.',
    theirWords: ['“Integration” — answering whether his current work is custom development or integration of existing platforms.'],
    needs: [
      'Unknown beyond “integration”. His business is AI surveillance/smart security, so integration likely involves connecting hardware or platforms, but that is a hypothesis, not a stated need.',
    ],
    capabilities: ['custom_software'],
    missing: [
      'Which platforms or systems he integrates (cameras/VMS, AI models, access control, ERP, payments).',
      'Whether he is looking for a development partner or simply answering a scoping question.',
      'Budget, timeline and whether the integration is a service he sells or a need he has.',
    ],
    action:
      'Reply with one concise message that acknowledges the answer, asks a single clarifying question about what he integrates, and offers a short call. Do not send a capability deck.',
    draft:
      'Hi <prospect first name>,\n\nThanks — integration of existing platforms it is. So I don’t send you anything irrelevant: what are you integrating (for example cameras/VMS, AI models, access control, ERP)? And are you looking for a development partner for that work, or just mapping your current setup?\n\nIf useful, I’m happy to share a short capability note.\n\n<rep first name>',
    success:
      'A.F. clarifies the integration need and whether he wants a partner; a call is booked or the lead is closed as informational. No revenue is assumed.',
    risks: [
      '“Integration” is one word; do not build pipeline on it.',
      'The outbound greeting used a wrong name (stored identity is contaminated); fix identity before outreach.',
    ],
  },
  {
    leadId: 'b0e6834c-3f18-45ed-8522-08f88fb38a52',
    initials: 'A.P.',
    company: 'KostWire / NimbusStack',
    relationship: 'talent',
    relationshipDetail:
      'Reciprocal inquiry. He asked whether the rep is open to new work; the rep answered. Not a purchasing opportunity on current evidence.',
    channel: null,
    publicContext:
      'A.P. describes himself as a DevOps strategist and FinOps expert, founder of KostWire. From his profile; not independently verified.',
    currentContext:
      'The rep connected and said he is open to new work, builds full-stack web and cloud products (React to AWS), and asked what A.P. has in mind. A.P.’s question (“are you open to new work”) was sent 12-10; the rep replied the same day. Waiting on A.P.',
    theirWords: ['“Are you open to new work.”'],
    needs: [
      'Unknown. The question is directed at the rep’s availability; it could be hiring, a partnership or a project.',
    ],
    capabilities: ['custom_software'],
    missing: [
      'What “new work” means — hiring a contractor, engaging a delivery partner, or exploring a collaboration.',
      'Budget, timeline and his current context (KostWire is FinOps/cloud cost).',
      'Whether the inquiry is about the rep individually or Breakthrough Pulse.',
    ],
    action:
      'Hold, then send one concise follow-up (if no reply in ~5 business days) that makes the availability concrete and asks whether he is hiring a contractor or looking for a delivery partner. Do not pitch twice.',
    draft:
      'Hi <prospect first name>,\n\nFollowing up on your question — I’m open to new work. To point you the right way: are you looking to bring someone on as a contractor, or for a delivery partner for a client project? Either works; a one-line note helps me respond properly.\n\n<rep first name>',
    success:
      'A.P. clarifies the shape of the opportunity; if he is hiring, a call is booked, and if not the lead is marked warm/not-now. Recorded as talent/contracting, not a deal.',
    risks: [
      'The stored company and contact fields are contaminated and the outbound greeting used a wrong name; fix identity before outreach.',
      'A double push could feel like spam; one follow-up only.',
    ],
  },
  {
    leadId: '479a5b28-7e1b-4a5d-98e1-b1870d35be80',
    initials: 'L.L.',
    company: 'Growcom / Stackworx (Cape Town, South Africa)',
    relationship: 'partnership',
    relationshipDetail:
      'Partnership inquiry + channel preference. He reached out with a broad economic model and a desire to work together; no specific software need is stated. Not qualified.',
    channel: 'whatsapp',
    publicContext:
      'He describes Stackworx as an IT company and Growcom as an economic model spanning healthcare, retail, farming, financial services and education. From his message; not independently verified.',
    currentContext:
      'L.L. sent a long WhatsApp-style message saying he prefers WhatsApp, does not have LinkedIn on his phone, outlined a large economic model, and asked for the rep’s email to show his model. The rep gave a personal email address and later said the email had not arrived, asking him to resend. No reply since 12-07. Waiting on L.L.',
    theirWords: [
      '“I prefer whatts app … I dont have Linkedin on my phone.”',
      '“Ons moet kyk hoe ons kan saamwerk.” — we must see how we can work together.',
      '“Send me your email address TO SHOW YOU MY MODEL.”',
      'Outline: 500 semi-private hospitals, supermarkets and farms, financial services, and a university of entrepreneurship; Stackworx as the IT company.',
    ],
    needs: [
      'A working relationship (“work together”) — the commercial meaning is unstated.',
      'To share his model; he believes it is worth showing.',
    ],
    capabilities: ['custom_software', 'product_operations'],
    missing: [
      'What “work together” means: building software for the model, investment, distribution, or something else.',
      'What the email he sent contained (the rep never received it).',
      'Decision authority, budget and timeline.',
      'Whether Stackworx is the IT arm that would buy build services.',
    ],
    action:
      'Reply on WhatsApp (the channel he asked for) with a short note: acknowledge him, confirm the rep’s email on file, ask him to resend the model, and ask one question about what “work together” would look like. Do not pitch.',
    draft:
      'Hi <prospect first name>,\n\nThanks for the context — I’d like to see your model. I didn’t get your email; could you resend it to the address I sent? So I can be useful: when you say work together, do you mean building software for the model, or something else?\n\n<rep first name>',
    success:
      'L.L. responds on WhatsApp and shares the model or clarifies what he wants; a concrete next step (a call or a scope) or a polite closure. The channel is recorded as WhatsApp.',
    risks: [
      'The model is broad and non-specific; do not commit resources or treat it as a qualified opportunity.',
      'The stored company and contact fields are contaminated (scraped headlines); fix identity before outreach.',
      'Do not put his phone number or email in writing anywhere.',
    ],
  },
]

export function maskName(name: string | null | undefined): string {
  if (!name || typeof name !== 'string') return '—'
  return name
    .split(/\s+/)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .filter(Boolean)
    .join('.')
}

/**
 * Attach the canonical recovery signal/evidence to each curated dossier. Only
 * dossiers whose lead is present in the input are returned; the caller decides
 * whether missing coverage is a failure.
 */
export function buildV142Dossiers(input: V142DossierInput): V142DossierRow[] {
  const queue = buildRecoveryQueue({
    leads: input.leads,
    messages: input.messages,
    now: input.now,
  })
  const byLead = new Map(queue.map((row) => [row.leadId, row]))
  const leadsById = new Map(input.leads.map((lead) => [lead.id, lead]))

  const rows: V142DossierRow[] = []
  for (const dossier of V142_DOSSIERS) {
    const lead = leadsById.get(dossier.leadId)
    if (!lead) continue
    const recovery = byLead.get(dossier.leadId) ?? null
    rows.push({
      ...dossier,
      signal: recovery?.signal ?? null,
      urgency: recovery?.urgency ?? null,
      relevance: recovery?.currentRelevance ?? null,
      permission: recovery?.communicationPermission ?? null,
      evidenceMessageId: recovery?.evidence?.messageId ?? null,
      ownerRepSuffix: lead.ownerRepId ? lead.ownerRepId.slice(-6) : null,
    })
  }
  return rows
}

const RELATIONSHIP_LABELS: Record<DossierRelationship, string> = {
  talent: 'Talent relationship',
  partnership: 'Partnership / referral channel',
  channel: 'Channel preference',
  opportunity: 'Potential purchasing opportunity',
}

function bullets(items: readonly string[] | null | undefined): string {
  if (!items || items.length === 0) return '_None recorded._'
  return items.map((item) => `- ${item}`).join('\n')
}

/** Render the sanitized internal dossier document. Never prints raw names or bodies. */
export function renderV142Dossiers(rows: readonly V142DossierRow[]): string {
  const summary = [
    '| # | Lead | Initials | Company | Relationship | Signal | Action | Permission |',
    '|---|------|----------|---------|--------------|--------|--------|------------|',
    ...rows.map(
      (row, index) =>
        `| ${index + 1} | \`${row.leadId}\` | ${row.initials} | ${row.company} | ${RELATIONSHIP_LABELS[row.relationship]} | ${row.signal ?? '—'} | ${row.action.split(';')[0]} | ${row.permission ?? '—'} |`,
    ),
    '',
  ].join('\n')

  const sections = rows.map((row, index) => {
    const lines = [
      `## ${index + 1}. ${row.initials} — ${row.company}`,
      '',
      `- **Lead:** \`${row.leadId}\``,
      `- **Owner rep:** \`…${row.ownerRepSuffix ?? '—'}\`  ·  **Permission:** ${row.permission ?? '—'}`,
      `- **Relationship:** ${RELATIONSHIP_LABELS[row.relationship]} — ${row.relationshipDetail}`,
      `- **Channel:** ${row.channel ?? 'LinkedIn / email on file'}`,
      `- **Canonical signal:** ${row.signal ?? '—'} (urgency ${row.urgency ?? '—'}, relevance ${row.relevance ?? '—'}) · evidence msg \`${row.evidenceMessageId ?? '—'}\``,
    ]
    if (row.publicContext) lines.push(`- **Public context:** ${row.publicContext}`)
    lines.push(
      '',
      '**Current relationship context**',
      '',
      row.currentContext,
      '',
      '**In their own words**',
      '',
      bullets(row.theirWords),
      '',
      '**What they actually need (their words only)**',
      '',
      bullets(row.needs),
      '',
      '**Relevant approved Breakthrough Pulse capabilities**',
      '',
      bullets(row.capabilities.map((id) => `${id} — ${capabilityLabel(id)}`)),
      '',
      '**Missing information**',
      '',
      bullets(row.missing),
      '',
      '**Recommended action (one)**',
      '',
      row.action,
      '',
      '**Success looks like**',
      '',
      row.success,
      '',
      '**Risks / guards**',
      '',
      bullets(row.risks),
    )
    if (row.draft) {
      lines.push('', '**Internal draft (review before use; do not send as-is)**', '', '```text', row.draft, '```')
    }
    lines.push('', '---', '')
    return lines.join('\n')
  })

  return [
    '# V14.2 recovered-opportunity dossiers (internal, sanitized)',
    '',
    'Source: V14.1 authorized production snapshot (2026-12-10) plus the canonical',
    'recovery projection in `src/lib/opportunities/recovery.ts`. People are initials;',
    'companies and lead UUIDs are retained so the dossiers are actionable. No raw names,',
    'message bodies, email addresses or phone numbers are committed. Generated by',
    '`scripts/qa/v142-dossier-dryrun.mjs`.',
    '',
    'Relationship types are kept distinct: **talent** (they want the rep as a contractor),',
    '**partnership** (referral/channel or collaboration), **channel preference**, and',
    '**opportunity** (a possible purchase). Only the last is a deal; none is treated as one',
    'until the prospect says so.',
    '',
    '## Summary',
    '',
    summary,
    ...sections,
  ].join('\n')
}

function capabilityLabel(id: string): string {
  switch (id) {
    case 'custom_software':
      return 'Custom software development'
    case 'product_operations':
      return 'Product operations tooling (Relay)'
    case 'creator_tooling':
      return 'Creator research and production tooling (Clipdesk)'
    default:
      return id
  }
}
