# Relay Ultra — completion matrix

Baseline (application code): `main` `2aa72161` (2026-12-16).
Production `https://relay.bpulse.dev` — **`74e0f3c9974ca4fd9420c9ef8adfe7e08f12bedf`**
from `/api/version` and `/api/deploy-status` (`state: live`, build `2026-12-16T18:06:58Z`).
Deploy Relay run `49867012110` completed successfully. Production carries the
`2aa72161` application code plus the completion-matrix documentation.

Local acceptance environment: disposable `relay_staging_local` schema +
`relay_local_mac` dev database, canonical live fixtures
(`tests/live-fixtures/provision.ts`), signed in as `aneeb@scout.dev`.
Screenshots: `artifacts/ultra-batch1/`, `artifacts/ultra-audit/`.

## Batch 1 — Employee 360 (complete)

Route: `/team/[repId]` (canonical) and `/team/ec4f844d-24ca-4fb5-ae4f-4138244abace`.

| Section | State | Evidence |
|---|---|---|
| Identity header | Recomposed: avatar + presence, role/team, availability, check-in, last activity, current work, one primary action + `Manage` menu + `Intervene` | `light-1440-overview.png`, `light-1440-manage-menu.png` |
| Overview | Daily target ring, today's executed bars, 7-day trend, workload, attention, identities, commercial outcomes, recent activity | `light-1440-overview.png`, `dark-1440-overview.png` |
| Work | Conversation-derived work, assigned tasks, employee-scoped opportunities + full-workspace link (Sales Leads no longer embedded) | `light-1440-work.png` |
| Profiles | Channels grouped under professional identities (2 people · 6 accounts), primary/operator/backup roles, canonical operating plan writer | `light-1440-profiles.png` |
| Performance | Period filter, daily completion, executed activity, commercial outcomes, eligible target, profile comparison, consistency heatmap, event records | `light-1440-performance.png` |
| Messages | Actual outbound drafts/sent records, state filter, empty state | `light-1440-messages.png` |
| Quality & feedback | Flags/reviews, training, learned preferences | `light-1440-quality.png` |
| Schedule & access | Working days/hours, capacity, availability, role/account | `light-1440-schedule.png` |

Responsive: 1440, 1920, 390 — **0 horizontal overflow** on every tab.
Light + dark verified. No page errors. The only console 401 is `/api/me/status`
before sign-in.

### Metric integrity fixes (shared loaders)

| Symptom | Root cause | Fix |
|---|---|---|
| `130 completed` vs `130 / 0` | `targetPct` fell back to the stored `commitment_progress` when no daily target existed | `targetPct` is now `0` unless a canonical target exists; new `hasTarget` flag drives "No target" copy |
| `43% attainment` vs zero activity | Same fallback invented a rate the event ledger could not explain | Attainment only from the target ledger; completion without a target is labelled "recorded", never scored |
| `4 follow-ups` vs `54 follow-ups` | Directory used lead-status lanes (`followed_up`/`contacted`) while `/chats` used conversation-state policy | `loadPeopleDirectory` now passes canonical `getInboxCountsForRepIds` into the directory |
| `0 replies waiting` vs oldest reply 168h | Same dual authority; the directory read owner-only team-day counts | One Inbox authority for `repliesWaiting` / `followUpsOverdue` / `staleFollowups` |
| Six profiles vs two identities | `identity_assignments` returned one row per channel and the header read it flat | `loadRepBasics` groups channels by `personKey`; header shows the person, Profiles shows the group |
| Header said "No profile assigned" while Profiles showed one | Header read legacy assignments; the operating plan was the truth | `loadRepBasics` falls back to the canonical operating plan when assignments are empty |

### Shared kit fixes

- `OpsRing` no longer draws a stray dot at 0%.
- `OpsStatStrip` now honours its `columns` prop with a real grid (2×2 instead of
  3+1), so every metric band is consistent.

## Batch 1 companions (complete)

| Route | State | Evidence |
|---|---|---|
| `/team/profiles/[id]` | Ops-kit identity header, stat strip, channel progress rings + target bars, collapsed contextual target/people editors | `artifacts/ultra-batch1/profile360-new2.png` |
| `/admin/targets` (Work Setup) | Ops-kit header, stat strips, person → profile → channel → save flow, advanced allocation behind disclosure | `artifacts/ultra-batch1/worksetup-new.png` |

## Batch 2 — Communication and Sales (in progress)

| Route | State | Notes |
|---|---|---|
| `/team/quality` | **Done** — master-detail review workspace | compact filter toolbar, message queue, inline review panel on desktop, intelligence below the queue; `artifacts/ultra-batch1/quality-selected2.png` |
| `/chats` | Present — unified palette | master-detail exists; composer still shows "No sending profile" until a workspace identity is chosen |
| `/leads` | **Done** — quiet next-action links, unified palette | `artifacts/ultra-batch1/leads-new.png` |
| `/leads/[id]` | Present — unified palette, stage strip, ownership rail, tabs | `artifacts/ultra-batch2/unified-lead-detail.png` |

## Batch 5 — Global consistency (applied)

The authenticated app now shares one material language:

- `.relay-app` remaps the legacy warm tokens (`bone`, `line`, `ink`, `graphite`,
  `stone`, `orange`, `cobalt`, `status-*`) to the ops palette **inside the app
  shell only**. The marketing site keeps its own identity.
- `V4Panel`, `V4PanelHeader`, `V4StatStrip`, `V4Chip`, `V4Avatar`, `V4Empty` and
  `V4Eyebrow` now delegate to the ops kit, so no page carries a competing
  component system.
- `OpsStatStrip` fills the last grid row, so a wrapped metric band never shows a
  dead gray block.
- Verified across 21 authenticated routes at 1440×900: **0 horizontal overflow,
  0 page errors**.

## Acceptance evidence (this cycle)

- Batch 1/2: 11 authenticated routes × 2 viewports (1440×900, 390×844):
  **0 horizontal overflow, 0 page errors**; light + dark captured for the rep
  dashboard, chats and lead detail.
- Batch 3: lead detail, chats and prospect re-checked at 1440 and 390 — 0
  overflow, 0 page errors; the lead Overview is 2,719px (was 12,874px) and the
  Quality page 2,642px (was 7,925px).
- Post-merge sweep (12 surfaces × 1440/390) after rebasing onto the Upwork
  mission: 0 overflow; the only pageerror was React dev-mode component profiling
  on `/reports` at 390, which does not run in a production build.
- Batch 4: AI Operations (populated from the real 10-job queue), System (real
  scheduled-job evidence), Chats (permission block), the sales report funnel and
  `/performance` trend all verified at 1440 and 390 — 0 overflow, 0 page errors.
- `tsc --noEmit` clean; changed files lint **0 errors**; `next build` succeeded.
- Targeted regressions: 68 + 122 + 64 + 50 tests pass across the rep surface,
  inbox, sender identity, lead detail, prospect, job quality, admin and reports.
- Production `74e0f3c9` live; `/`, `/login`, `/pricing`, `/docs` 200 and the
  authenticated routes redirect to login when signed out.

## Batch 3 — commercial intelligence (this cycle)

### Lead Detail
- The two most recent conversation turns now sit directly under the commercial
  decision (`Latest conversation`), so the rep sees what the client last said
  without scrolling to History.
- The "why" explainer no longer repeats the decision title or the recommendation
  already shown in the decision card; the recommendation moved into its expanded
  details.
- The identity header stacks on small screens instead of crushing the name.

### Chats
- The right rail opens with a **Client** block (person, role, company, owner,
  channel) and states the canonical **Relationship** — waiting on prospect/rep,
  follow-up timing and the next action — instead of only a stage label.

### Prospect Analyzer
- A ranked sender list of all-0% matches no longer renders; it is replaced by a
  single line saying there is nothing to compare. A ranking now appears only when
  at least one profile has a scored match.

### Duplicate-record investigation (no code change)
- Opportunities: the eight "Rebuild checkout and payments" dossiers carry eight
  distinct `dedupe_key` values (`acmecheckout::…`) and are distinct canonical
  records. `listDossiers` selects `*` with no join, so the list is not multiplied
  by a projection. The local rows are manual test inputs (`source = manual`,
  `source_ref = acme-checkout-mxdtc4yd`), and the shared discovery title is why
  they read as duplicates. The UI now leads with the company.
- Tasks: the "duplicate" rows are distinct tasks with distinct ids; the row now
  carries profile/company context.
- Conclusion: no frontend dedupe was added, and no historical rows were deleted.

## Batch 4 — owner intelligence and operational control (this cycle)

### AI Operations (new `/admin/ai-operations`)
- Reads the canonical operational job queue and `ai_traces` side by side: running /
  queued / completed / failed, initiator, provider and model, start and completion
  timestamps, duration, tokens, **estimated** cost, result and retry eligibility.
- Operation-volume timeline, usage-by-function bars, and a per-operation inspect
  panel with context, result and error.
- Filters by function, state and employee; periods 24h / 7d / 30d.
- Cost is labelled estimated; a missing trace reads as "no model call recorded",
  never as zero. No operation or cost is fabricated.
- `/admin/system` now aggregates the recorded scheduled jobs by function (last run,
  done/failed/queued) and links to the command center. Reads use the service client
  with an explicit organization filter — the same pattern as admin health — because
  RLS on these tables denies the app role.

### Chats — mandatory permission correction
- The canonical communication permission (suppression, explicit opt-out, terminal
  status, plain decline) is now shown in the rail **before** the composer and as a
  composer banner. It is computed by one shared `communicationPermissionFor` helper
  used by both surfaces; execution-time gates are unchanged and no second policy was
  introduced.

### Performance
- `/performance` gains a stacked daily-actions trend (connections, replies,
  follow-ups, meetings) alongside the existing heatmap, from the same canonical
  daily counts.

### Reports
- The sales "at a glance" prose becomes a divided stat band, and the progression
  table gains a stepped commercial funnel. Both draw the existing canonical cohort.

### Training
- Reviewed, not redesigned. The eight-day curriculum, exercises, manager scoring,
  needs-coaching status and manager review queue are present. Remaining: linking
  confirmed message-quality flags into coaching.

## Batch 5 — deployment visibility (this cycle)

- New `/admin/deployments`: the running build SHA and build time, the app /
  scoring / buyer-intent versions, the database and auth providers, and the last
  recorded deploy state. Read server-side from the same evidence as the public
  version endpoint; release history is explicitly stated as not persisted.
- Added to the System / Quality index and the Admin → System nav group.

## Batch 6 — P0 performance and coaching completion (this cycle)

### Performance
- `/performance` now leads with **Actual versus eligible targets** from the same
  canonical `loadTargets` authority Team Performance uses. Each lane shows
  progress / goal and status; a lane with no target reads **No target** and is
  never drawn as underperforming. Every lane drills into the underlying events.
- The rep page already carries the consistency heatmap and the stacked daily
  actions trend added in batch 4.

### Quality → coaching lifecycle
- Team Training now has a **Quality → coaching** panel built from the canonical
  reviewed feedback and the REVIEW tasks the review writer opens: confirmed
  concern, category, coaching note, approved alternative, the coaching task
  (with its status), the best-fit curriculum exercise, and a **recurring** badge
  when a rep has more than one confirmed flag in the same category.
- Unreviewed AI flags never appear; nothing is auto-penalised.

### Reports
- Pipeline gains a stage-distribution visual above its table; Activity gains an
  event-composition chart, explicitly labelled as a sample when the view is
  capped, never a business total.

### System health honesty
- The System surface now states **Not verified** for backup and restore, names
  the exact required actions (confirm a destination and retention, run one
  isolated restore, record the evidence), and links to the live integrity read.
  No fake healthy status, no credential, no infrastructure change.

## Batch 7 — final closure (this cycle)

### Coaching lifecycle, made executable
- A review that adds a coaching note now opens the REVIEW task with the
  **best-fit curriculum exercise named in the description** and a **7-day
  deadline**, and the rep's Training page lists their **required corrections**
  with the deadline, the exercise link and the source lead.
- The manager side (batch 6) shows the confirmed concern, the coaching task and
  the exercise, plus the recurring badge. No second training system.

### Performance comparisons
- `/performance` target panel now switches **Today / Last 7 days / Last 30 days**,
  each from the canonical target authority with a per-lane drill-down.

### Backup certification preparation
- `docs/RELAY_BACKUP_AUTHORIZATION_REQUEST.md` — the single owner request:
  required access, the (currently unknown) destination, the isolated restore
  procedure, expected recovery point, required evidence, operational risks, and
  the exact commands needing approval. Backup stays **Not verified** until real
  evidence exists.

## Route inventory

Status: **Done** = recomposed + browser-verified; **Present** = works and is on
the unified palette, composition pass pending; **Pending** = not yet started.

| Route | Role | Purpose | State |
|---|---|---|---|
| `/dashboard` (rep) | Rep | Daily command center | **Done** — progress ring + honest stats, filterable prioritized queue, manager-attention / coaching rail |
| `/dashboard` (owner/manager) | Owner/Manager | Team brief | Present (transformed earlier) |
| `/team` | Owner/Manager | Team command center | Present (transformed earlier) |
| `/team/people` | Owner/Manager | People directory | Present (transformed earlier) |
| `/team/[repId]` | Owner/Manager | Employee 360 | **Done** |
| `/team/profiles` | Owner/Manager | Work Setup | **Done** |
| `/team/profiles/[id]` | Owner/Manager | Profile 360 | **Done** |
| `/team/quality` | Owner/Manager | Message review | **Done** — master-detail; queue bounded to an internal scroll |
| `/team/performance` | Owner/Manager | Team performance | Partial — trend, funnel, rep/profile/source comparisons, targets |
| `/team/tasks` | Owner/Manager | Team tasks | Pending |
| `/team/groups` | Owner/Manager | Teams | Pending |
| `/team/training` | Owner/Manager | Training review | **Done** — readiness, review queue, scoring, and the quality → coaching lifecycle panel |
| `/chats` | Rep/Manager | Communication workspace | **Done** — three regions; composer sending-profile selector; rail carries client + relationship |
| `/leads` | Rep/Manager | Sales directory | **Done** (quiet next actions, unified palette) |
| `/leads/[id]` | Rep/Manager | Lead detail | **Done** — decision leads, latest conversation under it, history behind disclosure, mobile header stacks |
| `/leads/new`, `/leads/import` | Rep/Manager | Lead creation | Pending |
| `/opportunities` | Rep/Manager | Opportunity pipeline | Present (unified palette; duplicate dossiers remain a data issue) |
| `/opportunities/[id]` | Rep/Manager | Opportunity detail | Pending |
| `/prospect` | Rep/Manager | Prospect Analyzer | **Done** — flow verified end to end; 0% sender rankings suppressed |
| `/upwork`, `/upwork/[id]`, `/upwork/new` | Rep/Manager | Upwork workspace | Present — job dashboard densified with a stat band and a canonical fit meter per row |
| `/tasks` | Rep/Manager | Execution workspace | **Done** — filter disclosure, profile context on rows |
| `/performance` | Rep | Rep performance | Partial — heatmap, stacked daily trend, breakdown, actual vs eligible targets across today / 7d / 30d; activity-by-channel and profile visuals still absent |
| `/reports`, `/reports/*` | Owner/Manager | Analytics | Partial — sales funnel + stat band, revenue metric strip, pipeline stage visual, activity composition; deeper revenue/acquisition/efficiency workspaces absent |
| `/admin` | Admin/Owner | Operational control center | **Done** (defaults to Organization overview) |
| `/admin/ai-operations` | Admin/Owner | AI operations command center | **Done** — jobs + traces, running/queued/done/failed, cost, inspect |
| `/admin/*` | Admin/Owner | Admin sub-areas | Partial — AI Operations, scheduled jobs and Deployment are new; backup/restore evidence and the remaining sub-areas keep their earlier compositions |
| `/studio`, `/studio/*`, `/content*` | Rep/Manager | Studio & content | Pending |
| `/settings`, `/account` | All | Personal settings | Present (unified palette) |
| `/profile-intelligence` | Owner/Manager | Identity intelligence | Pending |
| `/manage-profiles`, `/profiles` | Rep/Manager | Profile management | Pending |
| `/facts`, `/archive`, `/notifications` | All | Supporting surfaces | Pending |
| `/relay`, `/relay/persona-daily` | Rep | Relay surfaces | Pending |
| `/workspace/[id]` | Rep | Revenue workspace | Pending |
| `/accounts`, `/accounts/[company]` | Owner/Manager | Accounts | Pending |
| `/accountability`, `/training` | Rep/Manager | Accountability/training | Pending |

## Remaining confirmed defects

1. `release-manifest.json` is stale (`7e2dc40d`, `deploymentSha: null`) and cannot
   certify production. Production SHA is read from `/api/version` instead.
2. `/opportunities` still lists four distinct "Acme Checkout …" companies with the
   same discovery title. The company is now the primary line, so they are
   distinguishable; the underlying discovery title is not deduplicated.
3. `/tasks` duplicate-looking rows are distinct tasks; the profile context is now
   shown so they are distinguishable.

## Resolved this cycle

### Rep Dashboard — recomposed as a daily command center

- The first viewport now answers what to do, which profile is operating, who is
  waiting and what is done: a target ring + a divided stat band (client replies,
  follow-ups, overdue, recorded activity), one filterable prioritized queue, and a
  context rail (manager attention, coaching, signals, drafts, Upwork).
- The separate next-action banner is removed — the top recommendation is no longer
  repeated above the queue, in "Important client replies" and in the queue itself.
- Check-in state is reported apart from recorded activity (`Recorded today · N
  manual · M system`).
- Profile switching moved into the header; the "Today by profile" breakdown and the
  access-confirmation flow remain.

### Chats

- The composer offers the profiles the rep can actually operate and persists the
  choice on the lead (`/api/leads/[id]/sender-profiles`), replacing "No sending
  profile → Assign profile" with a real selector. The honest empty state remains
  when the rep has no operable profile.
- The right rail states the lead's channel identity alongside stage, score and
  intent.

### Lead Detail

- The Overview rendered all 104 history entries open (12,874px page). History is now
  behind its disclosure — the page is ~2,600px and the latest conversation and next
  action lead.
- "Another sender is a stronger match" at 0% vs 0% is no longer shown; the banner
  requires a genuinely higher best match.

### Upwork

- The five KPI cards are now one divided stat band; every job row carries a
  canonical fit meter so the pipeline reads as a comparison.

### Quality

- The message queue is bounded to an internal scroll instead of growing the page to
  ~7,900px.

### Earlier in this cycle

- `/dashboard` dead gray block under "Commercial progress" — `OpsStatStrip` now
  spans the last item across the wrapped row.
- `/leads` bright primary button in every row — next action is a quiet link.
- `/admin` defaults to raw reconciliation — `/admin` now lands on the
  Organization overview.
- Local bootstrap missing `neon_auth` runtime-role grants — the bootstrap now
  grants `relay_app` / `relay_service` on the auth schema.
- Employee metric contradictions — one Inbox authority, target-only attainment,
  grouped professional identities.
- Opportunity shortlist led with a shared title — the company is now primary.
- Task rows showed only "Urgency: urgent" — profile/company context is shown in
  both the board and the assignment table.
- Tasks filter bar — six always-visible selects are now behind a Filters
  disclosure carrying the active count.
- Opportunities — population strip (open/urgent/qualified/converted/high
  confidence) and a real intent distribution.
- Lead Detail — ranked-sender technical list collapsed behind disclosure.

## Next batches

- **Rep Dashboard** — accepted. The owner/manager brief at `/dashboard` is still
  the earlier composition.
- **Chats** — remaining: explicit communication-permission surfacing in the rail
  (declines/opt-outs stay enforced at send time), richer message-preparation
  context.
- **Lead Detail** — remaining: deeper progressive disclosure of research details
  and historical AI analysis; the left context rail is still the shell header
  plus a right context panel.
- **Prospect Analyzer** — remaining: capability requirements and relationship
  considerations in the visual summary.
- **Performance / Reports** — partially transformed. Remaining: weekly/monthly
  comparative charts on the rep page, a revenue/acquisition/efficiency BI
  workspace, and cohort drill-downs beyond the sales report.
- **Admin / AI operations** — AI Operations, scheduled jobs, Deployment and an
  honest backup panel exist. Remaining: backup/restore verification itself is
  outside this application (infrastructure), and the remaining admin sub-areas
  keep their earlier compositions.
- **Training** — the curriculum, manager scoring, needs-coaching status, the
  manager review queue and the quality → coaching lifecycle panel are present.
  Remaining: nothing further is claimed.
- **Studio / Settings / Onboarding** — not redesigned in this cycle.
- **Upwork** — owned by the separate Upwork Revenue OS mission; untouched here.