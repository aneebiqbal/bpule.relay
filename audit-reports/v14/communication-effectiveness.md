# Relay V14 — Communication effectiveness audit

Read-only audit of the message-generation path. No source files were edited, no tests
were run, no external model was called, production was not touched.

- Production baseline: `7c471eb64721cf8b68e6a42233361409481d418c`
- Audited tree: `f8aadb8f` (branch `feat/relay-v14`). `git diff 7c471eb6..HEAD -- src`
  is empty; the only commit on top of the baseline is a test file. Line numbers below
  are from `HEAD`.
- Note: `src/lib/content/**` is the social-post (LinkedIn/X/Instagram) studio. It is
  not on the 1:1 message path except for shared prompt fragments in
  `src/lib/ai/prompts.ts`. The 1:1 communication brief lives in
  `src/lib/ai/brief.ts` + `src/lib/generation/sales-context.ts`.

## Q1 — Where the brief is assembled, and whether the evidence is real

Two different writers assemble evidence differently.

**A. Lead workspace draft path (production): real evidence.**
`buildCommunicationBrief()` (`src/lib/ai/brief.ts:455`) → `compileCommunicationBrief()`
(`brief.ts:308`), injected by `buildUserPrompt()` (`src/lib/ai/draft.ts:384`). It carries:

- recipient name/role/company from the canonical identity (`brief.ts:315`),
- intent from trusted (verified) inbound turns (`brief.ts:335-336`),
- trusted history, interest, permission (`brief.ts:338-348`),
- shared/technical interests by token overlap between lead tags+signal and sender
  skills (`brief.ts:235-271`),
- sender expertise from matched proof cards / approved claims (`brief.ts:365-372`),
- `Evidence points`, `Source-backed facts` vs `Commercial hypotheses` with
  ref/excerpt/authority/freshness from `selectEvidenceForObjective()` over
  `lead.canonicalIntelligence` (`brief.ts:374-384`, `src/lib/relay/routing-context.ts:339`),
- contradictions, move, never-claim, product, learned preferences.

This is real, source-backed evidence when `canonicalIntelligence` exists. If it does
not, `selectEvidenceForObjective()` returns `[]` (`routing-context.ts:346`) and the
brief degrades to “Overlap: none approved”.

**B. Conversation composer (production): placeholder thesis, no canonical brief.**
`buildComposeUserPrompt()` (`src/lib/conversation/composer.ts:190`) assembles its own
sections and never calls `buildCommunicationBrief`. It always renders
`thesisPromptText(input.thesis ?? null)` (`composer.ts:240`), but no caller ever passes
`thesis` or `archetype` (the route body is only
`intent/instruction/previousText/profileId/strategy`,
`src/app/api/leads/[id]/conversation/compose/route.ts:19,39-45`; `git grep thesis` in
`src/components/conversation` and the conversation routes is empty). So every composer
draft is told:

> `Sales thesis: none established. Do not invent a commercial reason. Use only verified facts and ask one question.` (`sales-thesis.ts:111`)

even when the lead has canonical research. The rest of the composer prompt is real
(client, signal evidence, qualification notes, deal facts, open questions, recent
turns, `lastClientAnalysis.intent`), so this is a contradiction/under-sell, not a
fabrication.

## Q2 — Generic questions / repetitive openings across prospects

There is **no cross-prospect uniqueness mechanism**.

- `selectFewShotExamples()` (`src/lib/ai/few-shot.ts:22-48`) is deterministic top-2 by
  play/signal/tag score. Ties are broken by pool order, so the same lead profile keeps
  getting the same two examples.
- The only deterministic variation is in the no-provider fallback:
  `fallbackText()` picks an opener by `hashCode(company)` (`draft-stream.ts:649-654`,
  `657-662`).
- The gate blocks *generic* openers for cold outreach
  (`message-forge.ts:393-405`, `1066-1084`; `composer.ts:322-341`) and blocks repeating
  your own previous message (`message-forge.ts:942-947`, `composer.ts:382-383`), but
  nothing checks the opener against other prospects.
- `listRecentEdits(20)` (`composer.ts:144`) is per-seller edit learning, not opener
  diversity.

Smallest place to add one: rotate the few-shot pick by a stable lead hash, and inject a
bounded “openings already used on this profile” block into `buildUserPrompt()`
(`draft.ts:401-431`) / `buildComposeUserPrompt()` (`composer.ts:207-250`), sourced from
a bounded read of recent outbound first lines (the store already has
`listRecentEdits`; a `listRecentSentTexts(profileId, n)` would be the clean source).

## Q3 — Short replies, humor, authenticity

- **Short replies.** `messageKind('reply')` says “If they sent a brief/polite/unclear
  reply: respond in 1-2 sentences, warm and brief, no pitch”
  (`src/lib/ai/draft.ts:211-213`). But `normalizeVariant()` rejects any draft under 8
  words (`draft-stream.ts:739`), and `evaluateMessageStage()` flags any reply under 10
  characters (`src/lib/writing/engine.ts:779`). A legitimate one-line answer can therefore
  be scored as failing. The composer has no minimum (`composer.ts:351-389`).
- **Humor.** Only the lead draft route handles it: `HUMOR` regex
  (`src/lib/relay/conversation-engine.ts:84`), `primary='humor'` (`:259-260`), and
  `buildReplyStrategy` → goal “Acknowledge the joke warmly — do NOT pitch”, CTA “None”
  (`:633-642`). The composer and the inbound-reply route have no humor branch; the
  composer only sees the coarse `lastClientAnalysis.intent`, which has no `humor` value
  (`conversation/types.ts:57-63`).
- **Authenticity (“are you AI?”).** The rule text is present in both writers’ system
  prompts: `AUTHENTICITY_RULES` (`src/lib/ai/prompts.ts:17`) is included by
  `baseDraftSystem` (`draft.ts:244`) and the composer `SYSTEM` (`composer.ts:59`). The
  gate blocks false human claims (`message-forge.ts:999`, `:771-787`). But
  `isAuthenticityQuestion()` (`message-forge.ts:765`) is **dead code** — only
  `tests/v121-factual-integrity.test.ts` references it. So there is no targeted
  instruction or gate branch when the client asks; it relies on the generic rule plus
  question coverage.

## Q4 — Declines and closure

**Lead draft path: strong.** `contactPermission()` hard-blocks opt-out/dead/no
(`src/components/leads/draft-gating.ts:248`, called at
`src/app/api/leads/[id]/draft/route.ts:116`); `resolveConversationIntent()` +
`objectiveFromThread()` + `isSilentObjective()` drive `draftObjective`
(`draft/route.ts:427-441`); `shouldSuppressDraft()` emits a `generation_block` and stops
(`draft/route.ts:458`, `revenue-strategy.ts:653`); `buildReplyStrategy()` forces
`CLOSE_LOOP` / no pitch for decline/closure/opt-out (`conversation-engine.ts:588-603`);
the UI hides reply drafting for declines (`draft-gating.ts:337-388`).

**Composer path: gap.** `composeMessage()` (`composer.ts:455-586`) never calls
`resolveConversationIntent`, `isSilentObjective` or `contactPermission`.
`composeForLead()` (`src/lib/conversation/service.ts:191`) has no permission check. The
only signal is a printed line, `Client's latest intent: not_interested (negative)`
(`composer.ts:237`), plus the generic system rule “accept it gracefully”
(`composer.ts:53`). A rep can therefore generate a follow-up pitch after a refusal.
The send boundary only blocks an *explicit opt-out* (`service.ts:259-262`), not a plain
decline.

## Q5 — Is the canonical identity guard on every writer?

Canonical authority: `correctRecipientGreeting()` / `validateRecipientGreeting()`
(`src/lib/identity/greeting.ts:203`, `:154`), recipient identity from
`resolveRecipientIdentity()` (`src/lib/identity/contract.ts:62`).

Invoked:

| Surface | Call site |
|---|---|
| Lead draft (DM/connection/followup/reply) | `normalizeClientGreeting` (`draft.ts:1027`, via `draft-stream.ts:729`) + `evaluateCommunication` (`message-forge.ts:885`) |
| Conversation composer | `correctRecipientGreeting` (`composer.ts:510,521,537`) |
| Inbound reply route | `correctRecipientGreeting` (`src/app/api/inbound/reply/route.ts:213-215`) |
| Connection note (prospect analyze) | `normalizeGreeting` wrong-name path (`src/lib/prospect/connection-note.ts:455-458`) |
| Send boundary | `validateRecipientGreeting` (`service.ts:42`), cached drafts re-validated (`service.ts:180-182`) |
| Upwork generate/reply | `evaluateCommunication` with identity (`src/app/api/upwork/jobs/[id]/generate/route.ts:563`, `.../reply/route.ts:239`) |

Bypasses / weak spots:

1. **Email writer: no guard at all.** `fallbackBody()` uses raw
   `lead.contactName.split(' ')[0]` (`src/lib/email/writer.ts:33`), and no
   `correctRecipientGreeting`/`validateRecipientGreeting` exists anywhere under
   `src/lib/email`. Production routes call it (`src/app/api/leads/[id]/email/route.ts`,
   `.../email/send/route.ts`).
2. **Upwork hardcodes the gate’s permission inputs.** `permission: 'permitted'`,
   `threadStatus: 'VERIFIED'` (`upwork/.../generate/route.ts:563-570`,
   `upwork/.../reply/route.ts:239-249`). The gate cannot block an ineligible or
   opted-out job.
3. **Inbound reply route has no decline/opt-out gate** (see Q4); it is also not
   referenced by any frontend caller (`git grep api/inbound/reply` in `src` is empty),
   so treat as secondary until confirmed live.

## Q6 — Founder profile/voice vs generic voice

Voice is used on every path: `injectStyleCard()` (`src/lib/style/inject.ts:11`) is
injected by `baseDraftSystem` (`draft.ts:222,258`) and the composer
(`composer.ts:246`), loaded per selected profile (`composer.ts:141-146`,
`draft/route.ts:176`). The composer also injects profile headline/skills/services/
differentiators as “What I can claim” (`composer.ts:199-205`).

Gaps:

- The draft path never calls `formatProfileBlock()` (only inbound/upwork/email do:
  `git grep formatProfileBlock`), so the founder’s bio/positioning/technologies reach
  the writer only through the brief’s `Sender facts` and the strategy block.
- `approvedClaimsFromSender()` (`message-forge.ts:794-829`) reads only proof
  summary/review/client + profile headline/currentRole/company — not
  skills/technologies/serviceCapabilities, unlike `toClaimableText()`
  (`generation/sales-context.ts:648-672`).
- Profile selection falls back to `profiles[0]` when no sender is stored
  (`composer.ts:136-140`), so a missing assignment silently picks an arbitrary voice.

## Q7 — Grounding/tone gate: what it blocks, and the withheld cases

`evaluateCommunication()` (`message-forge.ts:867`) blocks (REVIEW, text withheld) on
`identity`, `permission`, `grounding`, `unsupported_claim`, `name`
(`UNSAFE_KINDS`, `:832-834`); everything else is REGENERATE/REVIEW with the text shown
(`buildQualityState`, `:843-858`; `reviewDraftResult` sets `draftText:''`,
`draft-stream.ts:369-407`).

The V13.4 benchmark (`docs/v134-identity-benchmark.json`, fixture
`tests/fixtures/v134-identity-cases.json`) confirms 3 withheld cases, all from the
claim gate:

| Case | Gate | Reason |
|---|---|---|
| `v134-id-shared-first-name` | REVIEW, draft `""` | `Unsupported claim not in the approved evidence: "guarantees, and handling replays when dispatch rul"` |
| `v134-id-ambiguous-recipient` | REVIEW, draft `""` | `No greeting naming the recipient J. Smith` + `Unsupported claim ... "I have not built event-driven dispatch directly, so I won't pretend otherwise"` |
| `v134-id-corrupted-stored-identity` | REVIEW, draft `""` | `Unsupported claim ... "I work on platform tooling and had a similar data hygiene issue once"` |

Root causes (all in the gate, not identity):

1. **Negation false positive.** `portfolio_achievement`
   (`src/lib/relay/claim-grounding.ts:199-205`) matches `I have ... built` inside
   “I have **not** built”. `extractConsequentialClaims()` (`:377-401`) has no negation
   filter, so an honesty disclaimer is classified `portfolio_achievement` → critical
   (`:418-420,448`) → REVIEW. Same shape in `ungroundedClaim()`
   (`message-forge.ts:633-683`).
2. **Approved-evidence coverage gap.** `approvedClaims` at the gate is only
   `approvedClaimsFromSender` + product claims (`draft-stream.ts:152-155`), and
   `approvedClaimsFromSender` omits skills/technologies/serviceCapabilities
   (`message-forge.ts:794-829`). Truthful profile-backed first-person claims are then
   “not in the approved evidence”.
3. **Ambiguous-name greeting requirement.** For `J. Smith`, `recipientFirstName()`
   returns null (`greeting.ts:43-65`), so `correctRecipientGreeting` omits the
   salutation; `validateRecipientGreeting` then returns `no_salutation`, and the gate
   requires “No greeting naming the recipient” (`message-forge.ts:899-902`). A DM that
   cannot be named is withheld.

It is not literally silent (reasons are emitted as a `quality` event), but the reason is
misattributed as a grounding failure when the cause is a coverage gap / false positive,
so the rep cannot recover without changing the evidence set.

---

## Ranked minimal changes

1. **Un-negate the claim detectors** (fixes 1 withheld case, prevents recurrence).
   - `src/lib/relay/claim-grounding.ts:377-401`: skip a detector match when the clause
     negates the achievement verb (e.g. `/\b(?:not|n't|never|no longer)\b[^.!?]{0,25}$/`
     between the pronoun and the verb).
   - `src/lib/relay/message-forge.ts:668-682`: same guard in `ungroundedClaim()`.
   - One targeted test each.

2. **Pass the canonical claimable text into the gate** (fixes the other withheld cases).
   - `src/lib/ai/draft-stream.ts:152-155`: add
     `...(input.generationContext?.claimableText ?? [])` to `approvedClaims`.
   - This aligns the gate with what the writer was actually allowed to claim
     (`sales-context.ts:648-672`).

3. **Respect declines in the composer**.
   - `src/lib/conversation/service.ts:191` (`composeForLead`) or
     `composer.ts:455`: when `memory.lastClientAnalysis?.intent` is
     `not_interested`/`not_now` and `input.strategy` is null, force
     `respectful_ack` (and reject `followup`/`dm` intents). Mirrors
     `conversation-engine.ts:588-603`.

4. **Stop injecting the placeholder thesis in the composer**.
   - `composer.ts:240`: derive the thesis from `lead.canonicalIntelligence` when
     `input.thesis` is absent (or call `compileCommunicationBrief`); minimum safe
     version: drop the “none established / do not invent a commercial reason” line and
     rely on the existing job + evidence sections.

5. **Fix `normalizeClientGreeting`**.
   - `draft.ts:1027-1042`: only add a salutation for first-contact types
     (`connection`/`dm`/`upwork`); for `reply`/`followup` strip a leading greeting
     instead of adding one (match the composer’s `cleanMessage(midThread=true)`,
     `composer.ts:421-425`); preserve a leading `I`/`'m` instead of lowercasing it.

6. **Guard the email writer**.
   - `src/lib/email/writer.ts:112` (and the fallback at `:33`): run
     `correctRecipientGreeting(body, resolveRecipientIdentity({ contactName: lead.contactName }))`
     before returning.

7. **Derive Upwork permission/thread status** instead of hardcoding
   (`upwork/.../generate/route.ts:563-570`, `.../reply/route.ts:239-249`).

8. **Add opener diversity** (lower priority): rotate `selectFewShotExamples` by a stable
   lead hash and inject a bounded “openings already used on this profile” block into
   `buildUserPrompt`/`buildComposeUserPrompt`.

9. **Wire or delete `isAuthenticityQuestion`** (`message-forge.ts:765`): either add a
   targeted reply instruction when the latest inbound asks, or remove the dead export.

10. **Align the composer gate** with the forge gate (run `evaluateCommunication` on the
    composer’s final text, or at least share `BANNED_PHRASES`/`AI_TELL_PHRASES`) and
    enforce `BRIEF_TOKEN_BUDGET` (`brief.ts:66`, currently tests-only) /
    drop the duplicate objective-evidence block (`draft.ts:372-380` vs `:384`).

## Limitations

- The working tree was modified by another process during the audit (HEAD moved from
  `a67f7a3f` to `f8aadb8f`; source files re-committed with new mtimes). All line numbers
  were re-verified against `git show HEAD:<path>`; source is identical to the production
  baseline except for the V13.4 fix commits already in `7c471eb6`’s history.
- No live model call was made; generation behavior is read from prompts and the
  deterministic gate, plus the recorded V13.4 benchmark.
- `src/lib/content/**` was not audited as a 1:1 message path (it is the social studio).
