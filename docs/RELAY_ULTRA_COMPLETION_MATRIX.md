# Relay Ultra — completion matrix

Baseline: `main` `20e27e68ddd1918b61a8c437de649280b724927a` (2026-12-15).
Production `https://relay.bpulse.dev` — **SHA not verifiable from this environment**
(Cloudflare edge, no commit header; `release-manifest.json` is stale at
`7e2dc40d` with `deploymentSha: null`). Deployment remains gated by the owner.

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

## Batch 1 companions (present, not fully recomposed)

| Route | State |
|---|---|
| `/team/profiles/[id]` | Operating center exists (Overview, Channels, Conversations, Knowledge, Execution, Message quality, Commercial, History) but still uses the previous palette and a large channel card. Needs the ops-kit pass. |
| `/team/profiles` (Work Setup) | Person-first configuration exists from `99cf4093`; not re-verified in this pass. |

## Route inventory

Status: **Done** = recomposed + browser-verified in this pass; **Present** = works,
needs the ops-kit/consistency pass; **Pending** = not yet started.

| Route | Role | Purpose | State |
|---|---|---|---|
| `/dashboard` | Owner/Manager | Today execution workspace | Present (transformed earlier; dead space under Commercial progress) |
| `/team` | Owner/Manager | Team command center | Present (transformed earlier) |
| `/team/people` | Owner/Manager | People directory | Present (transformed earlier) |
| `/team/[repId]` | Owner/Manager | Employee 360 | **Done** |
| `/team/profiles` | Owner/Manager | Work Setup | Present |
| `/team/profiles/[id]` | Owner/Manager | Profile 360 | Present |
| `/team/quality` | Owner/Manager | Message review | Pending (filter-heavy, not master-detail) |
| `/team/performance` | Owner/Manager | Team performance | Pending |
| `/team/tasks` | Owner/Manager | Team tasks | Pending |
| `/team/groups` | Owner/Manager | Teams | Pending |
| `/team/training` | Owner/Manager | Training review | Pending |
| `/chats` | Rep/Manager | Communication workspace | Present (master-detail exists; old palette; composer lacks sending profile) |
| `/leads` | Rep/Manager | Sales directory | Pending (bright primary button per row, filter-heavy) |
| `/leads/[id]` | Rep/Manager | Lead detail | Pending |
| `/leads/new`, `/leads/import` | Rep/Manager | Lead creation | Pending |
| `/opportunities` | Rep/Manager | Opportunity pipeline | Pending (duplicate dossiers, long list) |
| `/opportunities/[id]` | Rep/Manager | Opportunity detail | Pending |
| `/prospect` | Rep/Manager | Prospect Analyzer | Pending |
| `/upwork`, `/upwork/[id]`, `/upwork/new` | Rep/Manager | Upwork workspace | Pending |
| `/tasks` | Rep/Manager | Execution workspace | Pending |
| `/performance` | Rep | Rep performance | Pending |
| `/reports`, `/reports/*` | Owner/Manager | Analytics | Pending |
| `/admin` | Admin/Owner | Operational control center | Pending (defaults to Issues & Data reconciliation) |
| `/admin/*` | Admin/Owner | Admin sub-areas | Pending |
| `/studio`, `/studio/*`, `/content*` | Rep/Manager | Studio & content | Pending |
| `/settings`, `/account` | All | Personal settings | Pending |
| `/profile-intelligence` | Owner/Manager | Identity intelligence | Pending |
| `/manage-profiles`, `/profiles` | Rep/Manager | Profile management | Pending |
| `/facts`, `/archive`, `/notifications` | All | Supporting surfaces | Pending |
| `/relay`, `/relay/persona-daily` | Rep | Relay surfaces | Pending |
| `/workspace/[id]` | Rep | Revenue workspace | Pending |
| `/accounts`, `/accounts/[company]` | Owner/Manager | Accounts | Pending |
| `/accountability`, `/training` | Rep/Manager | Accountability/training | Pending |

## Remaining confirmed defects

1. `release-manifest.json` is stale (`7e2dc40d`, `deploymentSha: null`) and cannot
   certify production. Production SHA must be read from the deployment itself.
2. Local dev database required a manual grant on `neon_auth` for `relay_service`
   after bootstrap; the bootstrap should grant runtime-role privileges itself.
3. `/dashboard` has a dead gray block under "Commercial progress" at 1440.
4. `/leads` renders a bright primary button in every row.
5. `/admin` defaults to raw reconciliation instead of an operational overview.
6. `/opportunities` shows duplicate dossiers ("Rebuild checkout and payments" ×4).

## Next batches

- **Batch 2** — Quality, Chats, Sales, Lead Detail.
- **Batch 3** — Prospect Analyzer, Opportunities, Upwork, Projects.
- **Batch 4** — Rep Dashboard, Performance, Reports, Admin, Studio, Settings.
- **Batch 5** — Global consistency + final acceptance.