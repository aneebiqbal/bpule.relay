# Relay Ultra — completion matrix

Baseline: `main` `94fe7326` (2026-12-15).
Production `https://relay.bpulse.dev` — **`94fe7326d11ead9906106095716a2be95601462a`**
from `/api/version` and `/api/deploy-status` (`state: live`, build `2026-12-15T22:52:13Z`).
Deploy Relay run `49666971380` completed successfully; local `main` and production
are the same commit.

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

- 11 authenticated routes × 2 viewports (1440×900, 390×844): **0 horizontal
  overflow, 0 page errors**.
- Light + dark captured for the rep dashboard, chats and lead detail.
- `tsc --noEmit` clean; `eslint` on changed files: 0 errors (15 pre-existing
  `react-hooks/purity` warnings); `next build` succeeded.
- Targeted regressions: 68 + 122 tests pass across the rep surface, inbox,
  sender identity, lead detail, prospect and job quality.
- Production `94fe7326` live; `/`, `/login`, `/pricing`, `/docs` 200 and the
  authenticated routes redirect to login when signed out.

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
| `/team/performance` | Owner/Manager | Team performance | Pending |
| `/team/tasks` | Owner/Manager | Team tasks | Pending |
| `/team/groups` | Owner/Manager | Teams | Pending |
| `/team/training` | Owner/Manager | Training review | Pending |
| `/chats` | Rep/Manager | Communication workspace | **Done** — three regions; composer now offers the rep's operable sending profiles and persists the choice |
| `/leads` | Rep/Manager | Sales directory | **Done** (quiet next actions, unified palette) |
| `/leads/[id]` | Rep/Manager | Lead detail | **Done** — history behind disclosure (page 12,874px → 2,598px); empty sender recommendation removed |
| `/leads/new`, `/leads/import` | Rep/Manager | Lead creation | Pending |
| `/opportunities` | Rep/Manager | Opportunity pipeline | Present (unified palette; duplicate dossiers remain a data issue) |
| `/opportunities/[id]` | Rep/Manager | Opportunity detail | Pending |
| `/prospect` | Rep/Manager | Prospect Analyzer | Present — flow verified end to end (input → decision → evidence → sender match → action); extracted fact vs Relay interpretation distinguished |
| `/upwork`, `/upwork/[id]`, `/upwork/new` | Rep/Manager | Upwork workspace | Present — job dashboard densified with a stat band and a canonical fit meter per row |
| `/tasks` | Rep/Manager | Execution workspace | **Done** — filter disclosure, profile context on rows |
| `/performance` | Rep | Rep performance | Pending |
| `/reports`, `/reports/*` | Owner/Manager | Analytics | Pending |
| `/admin` | Admin/Owner | Operational control center | **Done** (defaults to Organization overview) |
| `/admin/*` | Admin/Owner | Admin sub-areas | Pending |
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

- **Rep Dashboard** — done. Remaining: the owner/manager brief at `/dashboard` is
  still the earlier composition.
- **Chats** — three regions and the sending-profile selector are done. Remaining:
  richer communication-permission surfacing in the right rail.
- **Lead Detail** — history collapsed, empty sender recommendation removed.
  Remaining: deeper progressive disclosure of research details and historical AI
  analysis.
- **Prospect Analyzer** — flow verified end to end. Remaining: capability
  requirements and profile-match presentation polish.
- **Upwork** — dashboard densified, job workspace verified. Remaining: compact job
  comparison and application-history surface.
- **P1** — Tasks done; Quality queue bounded; Performance and Reports still to do.
- **Admin, Studio, Settings, Onboarding, Training** — untouched.