# Relay v14 — Rep / Manager / Owner usability & learning-loop audit

Read-only first pass. No source files edited, nothing committed, no production login, no sends.
Target surfaces: Today action queue, conversation prep/compose/send, feedback flagging + correction
learning, manager review/coaching, commercial outcome recording, product selection, mobile layout.

## Scope note (read first)

- Requested branch was `feat/relay-v14`; the checkout is **`diag/v13.4`** (`HEAD a17b5bca`).
  Production SHA `7c471eb6` is an ancestor of `feat/relay-v14`, **not** of this checkout
  (`git merge-base` = `f4d99c0f`). All file:line citations below are from the checked-out tree.
- `git diff --name-only 7c471eb6 HEAD -- src` = **11 files**. Every audited surface is byte-identical
  to production except `src/lib/conversation/composer.ts` and `src/lib/conversation/service.ts`
  (plus `src/lib/identity/greeting.ts` and two other outbound writers). On production, those files
  still contain the recipient-greeting identity guard (`correctRecipientGreeting` /
  `validateRecipientGreeting`) that this checkout has **removed**. Findings F3/F4 below are about
  identity *labelling*; the production greeting guard is an additional protection this branch lost.
- Nothing here was verified in a browser; severity is from code reading only.

---

## 1. Today action queue — what it recommends, and where the source is

**Verdict: the recommendation is derived from real conversation state. No AI, no invented facts.**

Pipeline (all server-side, one request):

1. `src/app/(app)/dashboard/page.tsx:144-158` loads `store.getTodayDashboard()`,
   `store.getRelayQueueData()` and `loadRepDay()` in one batch.
2. `src/lib/store/supabase-store.ts:6677-6748` (`getRelayQueueData` / `fetchLeadsWithMessages`) reads
   real `messages` rows and `conversation_states` for the rep's owned leads.
3. `src/app/(app)/dashboard/page.tsx:176-191` builds the queue with `buildRelayQueue`
   (`src/lib/relay/queue-engine.ts:132-263`) and role-filters it.
4. `src/app/(app)/dashboard/page.tsx:344-393` ranks via `rankNextActions`
   (`src/lib/relay/next-best-action.ts:58-119`) and applies a live-conversation override
   (`src/lib/relay/live-opportunity.ts:23-137`).
5. `src/app/(app)/dashboard/page.tsx:411-423` merges into `unifiedTasks`
   (`src/lib/tasks/load-unified-tasks.ts:25-178`).
6. The rendered "Do this next" list is `projectDailyActions`
   (`src/lib/daily-actions/project.ts:49-279`), limited to **8** in
   `src/components/v4/v4-rep-home.tsx:141-145`.

Recommendation logic is genuine: replies first, then due follow-ups over fresh research, then
priority score, then due date (`next-best-action.ts:99-116`); reply/follow-up/cold timing is measured
from the last outbound message, not lead age (`queue-engine.ts:96-108`, `466-527`, `719-755`).

**Defect F1 (high) — every Today/Tasks row is labelled with the wrong sending identity.**
`nbaToRelayAction` sets `identity` from the *active workspace* (or identities[0]) for every action,
ignoring the per-lead sender profile that `NextBestAction.senderProfile` already carries:

- `src/app/(app)/dashboard/page.tsx:778-800` (`identity.id: null`, name/title/channel from
  `activeWorkspace ?? workspace.identities[0]`).
- Same bug duplicated in `src/app/(app)/tasks/page.tsx:219-248`.
- It surfaces in the UI because `toUnifiedTaskFromAction` copies `action.identity` into
  `profileId/profileName/channel` (`src/lib/tasks/map-unified-task.ts:40-42`) and
  `projectDailyActions` prints `profileName · channel` (`daily-actions/project.ts:79-81`).
- `resolveActiveWorkspace` silently defaults to the first identity when no cookie is set
  (`src/lib/workspace/resolve-active-identity.ts:49-50`), so a multi-profile rep sees all work
  tagged with one arbitrary profile. Evidence for a correct mapping exists:
  `NextBestAction.senderProfile` (`next-best-action.ts:164`, `234`) and `relayData.assignedProfiles`.

*Best next action:* resolve each action's identity from its own `senderProfile`/lead instead of the
active workspace; keep `identity.id = null` only when the lead genuinely has no sender profile.
Smallest correct change is inside `nbaToRelayAction` (both call sites), passing the assigned-profile
list that both pages already load.

---

## 2. Conversation preparation — evidence the rep actually sees

Loaded by `loadConversation` (`src/lib/conversation/service.ts:114-170`): ordered thread with
per-turn sender provenance, refreshed memory, stage label, saved draft, canonical next action,
suggested intent, timezone.

Prompt-side evidence (`src/lib/conversation/composer.ts:183-244`): client name/title/company,
signal evidence, qualification reasons, recent thread (client text fenced as untrusted data),
rolling summary, deal facts (need/timeline/budget/decision maker/objections/next steps/open
questions), sales thesis, archetype/strategy, seller claims, style card, prior edit preferences.

UI-side evidence (`src/components/conversation/lead-conversation.tsx`):
recipient header/name (`:792`), Deal facts (`:794-801`), open questions / buying signals /
objections (`:804-825`), last client analysis (`:827-833`), rolling summary (`:835-840`), thread
(`:346-384`), composer rationale (`:532-547` full variant / `:705-717`).

**Missing / wrong:**

- **F2 (medium) — the Conversation tab never shows which identity a new draft will send from.**
  `LeadConversation` accepts `sendingProfile` (`:105-116`) but only renders it in the `thread`
  variant (`:386-403`). The default lead route renders the `full` variant
  (`src/app/(app)/leads/[id]/page.tsx:112-114` default tab `overview`; conversation tab at
  `src/components/lead-workspace-async.tsx:171-175`), which has no "Sending as" line at all.
  Worse, `loadComposeContext` silently falls back to `profiles[0]` when the lead has no sender
  profile (`composer.ts:129-133`), so the writer can use an unintended identity with no warning.
  The `/chats` surface does this correctly (`src/app/(app)/chats/page.tsx:440`).

- Research/score evidence is thin in the conversation sidebar: canonical score reasons and signal
  evidence go into the prompt (`composer.ts:210-211`) but the sidebar shows only free-text facts.
  Not blocking; the `Overview` tab does show score breakdown.

*Best next action:* render the existing `sendingProfile` (or a "No sending profile" link) in the
`full` variant header, reusing the thread-variant markup; make the silent `profiles[0]` fallback
explicit rather than invisible.

---

## 3. Recipient vs sender visibility

Good surfaces exist and should be used as the pattern:

- Inbox header separates person / Profile / Owner / working status:
  `src/components/chats/thread-header.tsx:54`, `:73-78`.
- Lead page "Last send" strip resolves profile, actor, platform, verification:
  `src/components/sales/sender-identity-strip.tsx:32-82`
  (pure resolver `src/lib/sales/sender-provenance.ts:137-288`).
- Per-bubble provenance is resolved by `buildThread` (`src/lib/conversation/thread.ts:16-63`).

**Defects:**

- **F3 (medium) — every outbound bubble is named "You".**
  `src/components/conversation/lead-conversation.tsx:364`:
  `name={turn.role === 'me' ? 'You' : view.contactName ?? 'Client'}`.
  When a manager/admin/delegate opens a lead owned by another rep, all outbound turns read "You",
  even though `sender.actorName` is appended on the next line (`:900`). The primary label is wrong;
  the correction is secondary and easy to miss.
- **F1 (high)** above — Today/Tasks identity labelling.
- Production-only note: `7c471eb6` additionally runs a recipient-greeting guard on compose, send,
  inbound reply and connection notes; this checkout removed it. That guard prevents *greeting the
  wrong person*, which is a different failure from F1/F3 (wrong profile label).

*Best next action:* label the bubble from the resolved sender (`sender.actorName ?? (mine ? 'You' :
'Another sender')`), and never assert "You" unless `sender.actorRepId === current rep`.

---

## 4. Feedback flagging — write path, end to end

Path exists and is idempotent:

1. Rep clicks Flag on an outbound turn (`src/components/conversation/message-flag.tsx:63-212`;
   mounted at `src/components/conversation/lead-conversation.tsx:916-925` and
   `src/components/lead-workspace-simple.tsx:1306`).
2. `POST /api/leads/[id]/feedback` → `flagWeakMessage`
   (`src/app/api/leads/[id]/feedback/route.ts:25-56`; `src/lib/relay/feedback.ts:154-224`).
   One row per `(organization_id, message_id, signal_type)`; repeat returns `created:false`.
3. Manager reviews at `/manager/feedback` (`src/app/(app)/manager/feedback/page.tsx`;
   nav `src/lib/navigation/relay-shell-nav.ts:140`) → `reviewFeedback`
   (`feedback.ts:231-367`): audit event first (`feedback-audit.ts:59-86`), then status update,
   notification, preference, coaching task.
4. Approval with a category writes a communication preference
   (`feedback.ts:334-348` → `src/lib/relay/learning.ts:136-195`) and, with a coaching note, opens one
   REVIEW task (`feedback.ts:353-359`, dedupe `:388-425`).

**Defects / gaps:**

- **F4 (high) — the approved correction never reaches the canonical composer.**
  `retrieveCommunicationPreferences` is called from exactly two places: the legacy draft route
  (`src/app/api/leads/[id]/draft/route.ts:535-541`) and the executive brief
  (`src/lib/ai/brief.ts:522`). `composeForLead` / `loadComposeContext`
  (`src/lib/conversation/service.ts:172-198`; `composer.ts:122-140`) only read
  `store.listRecentEdits(20)`, which is a *different* store (`edit_learning`, rep-scoped,
  `supabase-store.ts:6202-6219`) built from send-time deltas. So the manager-approved alternative
  changes future drafts only in the legacy Overview composer, not in the Conversation tab composer.
  Mitigation: the default lead tab is Overview (`leads/[id]/page.tsx:112-114`), which does use
  `/draft`, so the loop works on the default surface — but the two composers disagree.
- **F5 (medium) — an unsent AI draft cannot be flagged.** `buildThread` drops messages without
  `sentAt` (`thread.ts:43-46`), and `MessageFlagControl` is only rendered per thread turn
  (`lead-conversation.tsx:916-925`). The composer area (`:520-590`, `:646-782`) has no flag action,
  and `saveDraft` stores text in `conversation_states.composer_draft`, not a `messages` row
  (`service.ts:200-216`), so there is no `message_id` to flag. A rep must log the message as sent
  before they can tell Relay it was weak — which is exactly when the damage is done.
- Flag reasons/categories are free text + enum; no linkage from a flag back to the draft that
  produced it beyond `lead_id` (no `generation_id`), so "why was this draft weak" is not machine-readable.

*Best next action for F4:* mirror the draft route — call `retrieveCommunicationPreferences` in
`loadComposeContext` (profile = resolved sender profile, channel, objective from
`commercial_state.objective`) and append the same `Learned preferences:` block the brief builder
uses (`brief.ts:486-488`). ~6 lines, no schema change.

---

## 5. Correction scoping — can a correction leak?

Store and apply code:

- Write: `src/lib/relay/feedback.ts:334-348` passes `profileId` (message sender profile, else lead
  sender profile, else `null`), `channel` (`channelForMessageType`, `:369-374`), `objective`
  (`commercial_state.objective`, `:376-379`), `category`, `preference = approved_text`,
  `sourceFeedbackId`. `recordCommunicationPreference` (`learning.ts:136-195`) always scopes by
  `organization_id = auth.orgId`.
- Read: `retrieveCommunicationPreferences` (`learning.ts:202-248`) filters by org + `status=ACTIVE`
  and applies `matchesScope` (`:91-94`): a row applies when the stored scope is null **or** equals
  the requested value; specificity only affects ordering (`:96-106`).

**Verdict: cross-organisation leakage is prevented (every query carries `organization_id`).
Cross-profile leakage is possible by design:**

- **F6 (medium) — a correction with no resolvable profile becomes org-wide.**
  `matchesScope(rowValue, requested)` returns true for `rowValue === null` regardless of the
  requested profile/channel/objective (`learning.ts:92-94`). `reviewFeedback` explicitly degrades
  `profileId` to `null` when neither the message nor the lead records a sender profile
  (`feedback.ts:338`), and `objective` is often null. Such a row is then returned for **every**
  profile in the organisation by the draft route (`draft/route.ts:536-541`). The code comments call
  this an intentional degradation, but it violates the "cannot leak to an unrelated profile"
  requirement whenever historical rows lack `sender_profile_id`.
- Secondary: the apply side is only the legacy composer (see F4), so today the leak surface is
  narrower than the storage model implies — but the data model permits it.

*Best next action:* make the trust boundary explicit — when `profileId` is null, do not write an
org-wide preference (skip recording and log), or store it with the lead owner's profile and never
match null against a known profile. One guard in `reviewFeedback`/`recordCommunicationPreference`.

---

## 6. Manager review / coaching — is there a real queue, and does it dedupe?

**Yes, but it is a flag list, not a task queue, and the coaching hand-off is conditional.**

- Queue: `GET /api/manager/feedback` → `listManagerFeedback`
  (`src/app/api/manager/feedback/route.ts:9-18`; `src/lib/relay/feedback.ts:485-547`), rendered by
  `src/components/manager/feedback-review.tsx` (open vs history sections). Scoped by
  `resolveOperationalScope`; ordered by `created_at desc`, limit 200.
- Dedupe:
  - flags: one row per `(org, message_id, signal_type)` with an explicit pre-check
    (`feedback.ts:180-190`) and a `23505` race backstop (`:209-220`);
  - coaching task: stable title + assignee + kind + open statuses, plus a race backstop
    (`feedback.ts:388-425`);
  - outcome coaching: stable per-rep title pre-check (`src/lib/training/coaching.ts:161-179`).
- Task surface for reps: `/tasks` (`assigned_tasks`, kind `REVIEW`); linked from the bubble
  (`message-flag.tsx:127-134`) and listed per lead (`feedback.ts:461-477`).

**Gaps:**

- **F7 (medium) — a coaching task is opened only when the manager approves *and* types a note**
  (`feedback.ts:353`: `input.action === 'approve' && coachingNote`). An approval with an approved
  alternative but no note produces no rep-facing task, so the most common review outcome has no
  coaching loop.
- The task title is opaque: `Coach — weak outreach message <uuid>` (`feedback.ts:427-429`); no lead
  company, rep name or category. Managers get a good list; reps get a bare UUID.
- No manager-facing task queue: the manager's review work lives only under Work → Feedback
  (`relay-shell-nav.ts:140`); there is no deduped "review due" counter on Manager Home.

*Best next action:* open the REVIEW task on every `approve` (use `coachingNote ?? approvedText`
slice as the description), and put the lead company + category in the task title.

---

## 7. Commercial outcome recording → reporting

Two parallel controls with different semantics — this is the worst finding in the set.

- `LeadLifecycleActions` ("Mark won" / "Mark lost") → `POST /api/leads/[id]/outcome`
  (`src/components/leads/lead-lifecycle-actions.tsx:67-90`, `:119-138`;
  `src/app/api/leads/[id]/outcome/route.ts:100-112`) emits `CLIENT_WON` / `LEAD_LOST` with a stable
  idempotency key. Reports count wins from these events
  (`src/lib/operations/performance.ts:162-165`; `aggregateMetrics` used by Today, Team, Reports).
- Meeting: `POST /api/leads/[id]/status` with `meeting_booked` sets `stage='meeting'` and emits
  `MEETING_BOOKED` (`status/route.ts:104-109`, `:135-151`); counted at `performance.ts:146-148`.
  `src/lib/sales/meetings.ts` is explicit that a meeting is **not** a win.

**Defects:**

- **F8 (critical) — the inline "Won" button on the lead Overview actually records a meeting.**
  `src/components/lead-workspace-simple.tsx:846-875`: the button labelled **Won** (`:861`) POSTs
  `status_type: 'meeting_booked'` (`:856`), which leaves `leads.status` unchanged
  (`status/route.ts:105-109`) and counts as a meeting in reports. The rep believes the deal is won;
  reporting sees a meeting and the win denominator is under-counted. The same page also renders the
  correct `LeadLifecycleActions` "Mark won" panel (`leads/[id]/page.tsx:130`), so two conflicting
  won/lost controls sit on one screen.
- **F9 (medium) — proposals cannot be recorded in a way that reaches reporting.**
  `proposal_sent` is accepted by the API (`status/route.ts:8-17`, `:120-122`) but emits **no** ledger
  event (only `meeting_booked`/`interested` do, `:135-137`), and `PERFORMANCE_ACTION_TYPES` has no
  `PROPOSAL_SENT` (`performance.ts:82-103`), so `aggregateMetrics` can only count
  `UPWORK_PROPOSAL_PREPARED` (`:149-151`). There is also no UI button for it (grep: only
  `meeting_booked` is referenced in any `.tsx`).
- Product selection exists only on the LinkedIn lead composer (personal / commercial mode +
  product picker, `lead-workspace-simple.tsx:145-148`, `:1139-1175`; sent as `productId` at
  `:353`). The Upwork flow selects a **profile**, not a product
  (`src/components/upwork-job-actions.tsx:130-134`), and its outcome recording is application-only.

*Best next action for F8:* one-line fix — either relabel the button to "Meeting booked", or point it
at `/api/leads/[id]/outcome {outcome:'won'}`. Removing the duplicate control is the cleaner minimal
diff. For F9: emit `PROPOSAL_SENT` and add it to `WORKED_TYPES` + `aggregateMetrics.proposals++`,
or delete `proposal_sent` from `STATUS_TYPES`.

---

## 8. Mobile — fixed-width / overflow-prone classes (candidates, not browser-verified)

No confirmed broken layout was found by reading; these are the concrete risk points with evidence:

- `src/app/(app)/chats/page.tsx:203` fixed viewport heights `md:h-[calc(100dvh-13rem)]
  lg:h-[calc(100dvh-7rem)]`; `:231` and `:310` `h-[calc(100dvh-14rem)]` on the mobile list/thread.
  If the header/section tabs wrap, the estimate drifts; children are `min-h-0` + internal scroll,
  so content scrolls rather than overflowing the page — but the composer can be squeezed.
- `src/app/(app)/chats/page.tsx:211`, `:227` `md:grid-cols-[minmax(240px,300px)_minmax(0,1fr)]`:
  at the 768px `md` breakpoint the thread gets ~430px; bubbles cap at `max-w-[85%]`
  (`lead-conversation.tsx:885`), so this is likely fine.
- `src/components/v4/v4-app-shell.tsx:413-415` fixed sidebar `lg:w-[216px]` / `lg:w-[68px]` (desktop
  only), mobile drawer `w-80 max-w-[85vw]` (`:477`) — bounded.
- `src/components/conversation/lead-conversation.tsx:327` and
  `src/components/lead-workspace-async.tsx:163` `lg:grid-cols-[minmax(0,1fr)_300px]`: single column
  below `lg`, no fixed width.
- `src/components/lead-workspace-simple.tsx:1383` `flex-1 min-w-[200px]` inside a wrapping flex —
  wraps to its own line under ~320px, no page overflow expected.
- `src/components/v4/primitives.tsx:198` `whitespace-nowrap` chips in `V4Chip` — parents use
  `flex-wrap`, so low risk.

*Best next action:* leave as-is pending a real device pass; if one change is wanted, replace the
magic `100dvh-14rem` with a flex column (`min-h-0 flex-1`) so the thread sizes to the viewport
instead of a hardcoded rem budget.

---

## Ranked minimal changes

1. **F8** — Fix the "Won" button (`lead-workspace-simple.tsx:856-861`): point it at
   `/outcome {outcome:'won'}` or relabel to "Meeting booked". One line; restores commercial truth.
2. **F1** — Resolve per-action identity from `nba.senderProfile` / the lead's sender profile in
   `nbaToRelayAction` (`dashboard/page.tsx:778-800`, `tasks/page.tsx:219-248`). Stops every Today and
   Tasks row being labelled with the active workspace identity.
3. **F4** — Call `retrieveCommunicationPreferences` inside `loadComposeContext`
   (`composer.ts:122-140`) and add the same `Learned preferences:` block used by
   `src/lib/ai/brief.ts:486-488`. Closes the approved-correction → future-draft loop on the
   Conversation tab.
4. **F6** — Refuse to store a preference with null `profileId`/`channel`/`objective`
   (`feedback.ts:334-348` or `learning.ts:136-151`), or stop matching null rows against a known
   profile (`learning.ts:91-94`). Prevents a correction leaking across unrelated profiles.
5. **F9** — Emit `PROPOSAL_SENT` and count it in `aggregateMetrics` (`status/route.ts:135-137`,
   `performance.ts:82-103`, `:149-151`), or remove the unused `proposal_sent` status.
6. **F7** — Open the REVIEW task on every approval, not only with a note; put lead company/category
   in the title (`feedback.ts:353`, `:427-429`).
7. **F3** — Label outbound bubbles from resolved sender, never blanket "You"
   (`lead-conversation.tsx:364`).
8. **F2** — Show the sending identity in the full conversation variant; surface the
   `profiles[0]` fallback (`lead-conversation.tsx:386-403`, `composer.ts:129-133`).
9. **F5** — Give the unsent draft a flag affordance (needs a target id; larger than the above, so
   deferred).
10. **Mobile** — no confirmed defect; re-verify on device before touching the dvh math.

Skipped: no new dashboard, no design-system proposal, no test suite run, no production access, no
browser verification, no commits. Risk: branch is `diag/v13.4`, not `feat/relay-v14`; 11 files
differ from production SHA `7c471eb6`, and the production recipient-greeting guard is absent here,
so identity conclusions are about labelling, not about production's greeting guard.
