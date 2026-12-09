# RELAY V13 — BD Communication Command Center (Agent 4)

Branch `v13-a4`, baseline `27d5ab3a`. Scope: Today/home/dashboard/prospect/relay
surfaces, the relay queue/ranking libs, and the chat/conversation/prospect
components. No external sending was automated; no file outside the Agent 4
ownership list was edited.

## 1. Current state at baseline

### Surfaces
- `/home` is an alias that redirects to `/dashboard` (`src/app/(app)/home/page.tsx:5`).
- `/dashboard` (`src/app/(app)/dashboard/page.tsx`) is the rep Today page:
  auth/role branch at `:66-96`, rep payload at `:98-113`, ranked actions at
  `:344-393`, Inbox counts at `:397-409`, presentation mapping at `:754-801`.
  It delegates rendering to `V4RepHome` / `V4ManagerHome` / `AdminDashboard`.
- `/relay` redirects to `/chats`; `/relay/persona-daily` redirects to `/content`.
- `/prospect` (`src/app/(app)/prospect/page.tsx`) is a tab workspace
  (Analyze / Recent / Saved / Watchlist / Fresh) with a load-failure alert at
  `:20-32` and `ProspectsWorkspace` at `:34-47`.
- `/chats` (`src/app/(app)/chats/page.tsx`) is the three-pane conversation
  workspace; queue list, filters, thread header, intelligence pane and
  conversation composer are all present (`:202-357`).

### Ranking / attention
- `src/lib/relay/queue-engine.ts` builds one task per attention kind and sorts by
  `priorityScore` (`:53-65`, `:224`).
- `src/lib/relay/next-best-action.ts` re-ranks into `NextBestAction`: replies
  first, then follow-ups over fresh research, then priority, then due time
  (`:99-116`).
- `src/lib/relay/today-counts.ts` is the shared Today KPI selector; the follow-up
  kind also drives the derived task `dueAt` in
  `src/lib/tasks/map-unified-task.ts:26,48`.
- `src/lib/operations/chat-queue.ts` owns the Inbox row priority band
  (`chatPriority` `:67-76`) and order (`sortChatRows` `:118-124`), consumed by
  `src/components/chats/chat-queue-list.tsx`.

### Ownership / profile / next action
- `ThreadHeader` shows owner, profile, coverage, source and the canonical reason
  (`src/components/chats/thread-header.tsx:47-121`).
- `LeadConversation` shows the sending profile, the suggested intent and one CTA
  (`src/components/conversation/lead-conversation.tsx:374-401`).
- `ChatIntelligencePanel` shows stage, score, intent, next action, tasks, notes
  and history (`src/components/chats/chat-intelligence-panel.tsx:83-217`).

## 2. Confirmed defects fixed

All in `src/lib/relay/queue-engine.ts`. The root cause was one pattern: a task's
`createdAt` was set to `lead.createdAt` for every kind, so the timestamp that
Today, `/tasks` and the follow-up schedule treat as “the moment the wait started”
was actually “the day the lead was added”.

1. **Reply wait measured from lead creation** (`buildReplyTask`, now `:349`).
   A prospect replying to a 30-day-old lead showed “30 days ago” and was
   classified as a long-overdue reply. Now `createdAt` is the inbound message
   time (`lastReply.sentAt ?? lastReply.createdAt`), which is what
   `rank-unified-tasks.isOverdue` (`src/lib/tasks/rank-unified-tasks.ts:38-41`)
   and the Today age label read.
2. **Follow-up timing measured from lead creation** (`buildFollowupTask`, now
   `:526`). The derived task `dueAt` is `action.createdAt`
   (`src/lib/tasks/map-unified-task.ts:26`), so every follow-up inherited the
   lead's age. Now it is the last outbound `sentAt`.
3. **Connection-message timing measured from lead creation**
   (`buildConnectionDmTask`, now `:395`). Now the DM wait starts at
   `connectionAcceptedAt` (fallback `lockedUntil`).
4. **Cold-lead threshold and claim used lead age** (`:225-236`,
   `buildColdLeadTask` `:719-753`). A lead added 11 days ago but contacted
   yesterday produced a false “Contacted 11 days ago, no reply” task. The wait
   is now measured from the last outbound message, and the evidence/claim say
   “No reply N days after your last message”. Leads with no loaded outbound fall
   back to `createdAt`, so no cold work can disappear.

Net effect: Today's “Do this next” ages, the reply-over-4h signal, the
follow-up due/overdue state and the cold-lead claim now describe the real
conversation instead of the lead's birthday. No new state, no new dependency.

## 3. Tests

New: `tests/relay-queue-attention-timing.test.ts` — 6 tests pinning reply,
follow-up, connection-DM and cold-lead timestamps, plus reply ordering by wait.

Run (all green):

```
npx vitest run tests/relay-queue-attention-timing.test.ts \
  tests/qa-today-next-action-order.test.ts tests/qa-relay-inbound-visibility.test.ts \
  tests/qa-relay-suppression-today.test.ts tests/qa-relay-rel-qa-003-today-count-parity.test.ts \
  tests/v9-today-queue.test.ts tests/qa-today-single-source.test.ts
# 7 files / 44 tests passed

npx vitest run tests/qa-20-oct-finalization.test.ts tests/relay-ux-2026-10-25.test.ts \
  tests/rep-home-assigned-visibility.test.ts tests/rep-home-inbox-parity.test.ts \
  tests/rep-home.test.ts tests/responsibility-coverage-contracts.test.ts \
  tests/responsibility-foundation-contracts.test.ts tests/task-execution-contracts.test.ts \
  tests/task-ux-contracts.test.ts tests/unified-tasks.test.ts tests/v3-team-operations.test.ts
# 10 files / 204 tests passed
```

`npx tsc --noEmit` is clean.

## 4. Needs browser verification (integrator)

- Today “Do this next” age for a reply now reads from the reply, not the lead;
  confirm a fresh reply shows minutes/hours, not days.
- `/tasks` overdue bucket: a reply older than 4h is overdue, a fresh reply is not.
- Follow-ups due show the last-send age; the overdue count still matches the
  Inbox “Follow-ups” tab.
- A lead contacted yesterday but created weeks ago no longer appears as cold.
- Cold-lead card copy reads “No reply N days after your last message”.
- Desktop and mobile Inbox / Today layouts unchanged.

## 5. Not fixed (outside Agent 4 ownership — report only)

- `src/lib/operations/chat-queue.ts:74` — `follow_up_due` is always priority
  `normal`, so a follow-up overdue by 12 days never reaches `critical`. Order is
  still correct within the band (oldest first), but the band understates severity.
- `src/components/execution/next-action-banner.tsx:33-37` — the banner links a
  reply/follow-up to `/leads/:id` (default tab), while the dashboard's own deep
  link uses `/leads/:id?tab=conversation`. Two “next action” destinations.
- `src/lib/rep-home/action-presentation.ts:116-124` — `overdueSeverity` treats
  any past timestamp as overdue; correct only because every caller now passes a
  real wait-start timestamp (this change makes that true for replies/follow-ups).
- `src/lib/relay/rep-performance.ts:69-71,103-105` — `replyRate` divides reply
  messages by contacted leads and can exceed 100%; `followupConversionRate`
  mixes all-time replies with follow-ups. Admin API only, no UI dependency found.
- `src/app/(app)/dashboard/page.tsx:359,480` — dead `reply-|followup-|…` prefix
  strip on `action.id` (ids are unprefixed since the `nbaToRelayAction` change).
  Harmless, left alone to keep the diff minimal.
- `src/lib/relay/thread-status.ts` `deriveThreadStatus` has no production caller;
  the live unverified signal is `ChatRow.needsReview` from `chat-queue`. Not a
  user-facing defect.

## 6. Blocked

None. No change required a file owned by another agent.
