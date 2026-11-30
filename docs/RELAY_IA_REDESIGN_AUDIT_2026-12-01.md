# Relay — Product UX Audit & Navigation Consolidation (2026-12-01)

> Sprint scope: full-product UX audit, information-architecture proposal, and the
> concrete fixes for the two defects reported on production (`relay.bpulse.dev`).
> Generated from source at commit `52e1a1a2` (branch `ci/auto-deploy`).

## 1. Method

- Inventoried every `page.tsx` under `src/app/(app)`, every sidebar entry in
  `src/lib/navigation/relay-shell-nav.ts`, and every redirect in `next.config.ts`.
- Resolved each route through `domainForPathname()` to find orphans (real pages
  with no navigation entry point).
- Reproduced the reported defects against production with an authenticated
  Playwright session as **Aneeb** (OWNER of `bpulse`) — see §3.

## 2. Current page inventory (81 routes)

| Route | Domain | Reachability |
|---|---|---|
| `/account` | Settings | nav |
| `/accountability` | Team | nav |
| `/accounts/[company]` | Sales | nav |
| `/accounts` | Sales | nav |
| `/activate` | — | **orphan** |
| `/admin/accountability` | Admin | nav |
| `/admin/activity` | Admin | nav |
| `/admin/ai-usage` | Admin | nav |
| `/admin/channels` | Admin | nav |
| `/admin/command/[repId]` | Admin | nav |
| `/admin/command` | Admin | nav |
| `/admin/command-center` | Admin | nav |
| `/admin/control-center` | Admin | nav |
| `/admin/dataset` | Admin | nav |
| `/admin/growth` | Admin | nav |
| `/admin/handoff` | Admin | nav |
| `/admin/health` | Admin | nav |
| `/admin` | Admin | nav |
| `/admin/people` | Admin | nav |
| `/admin/providers` | Admin | nav |
| `/admin/qa` | Admin | nav |
| `/admin/revenue-identities` | Admin | nav |
| `/admin/revenue-intelligence` | Admin | nav |
| `/admin/scoring-qa` | Admin | nav |
| `/admin/system` | Admin | nav |
| `/admin/targets` | Admin | nav |
| `/admin/training-data` | Admin | nav |
| `/archive` | Sales | nav |
| `/chats` | Inbox | nav |
| `/content/[id]` | Content | nav |
| `/content/drafts` | Content | nav |
| `/content/growth` | Content | nav |
| `/content/ideas` | Content | nav |
| `/content/new` | Content | nav |
| `/content` | Content | nav |
| `/content-v2/[id]/today` | Content | nav |
| `/content-v2/growth` | Content | nav |
| `/dashboard` | Home | nav |
| `/facts` | Admin | nav |
| `/home` | — | **orphan** |
| `/jobs/[id]` | Jobs | nav |
| `/jobs` | Jobs | nav |
| `/leads/[id]` | Sales | nav |
| `/leads/import` | Sales | nav |
| `/leads/new` | Sales | nav |
| `/leads` | Sales | nav |
| `/manage-profiles` | Team | nav |
| `/notifications` | Settings | nav |
| `/performance` | Insights | nav |
| `/profile-intelligence/[id]` | Team | nav |
| `/profile-intelligence` | Team | nav |
| `/profiles` | Team | nav |
| `/prospect` | Sales | nav |
| `/qa-v4` | — | **orphan** |
| `/relay` | — | **orphan** |
| `/relay/persona-daily` | — | **orphan** |
| `/rep/assigned-profiles` | — | **orphan** |
| `/reports/activity` | Insights | nav |
| `/reports` | Insights | nav |
| `/reports/pipeline` | Insights | nav |
| `/reports/revenue` | Insights | nav |
| `/reports/sales` | Insights | nav |
| `/reports/team` | Insights | nav |
| `/revenue/email` | Sales | nav |
| `/settings` | Settings | nav |
| `/studio/post-detail` | Content | nav |
| `/tasks` | Work | nav |
| `/team/[repId]` | Team | nav |
| `/team/eval` | Team | nav |
| `/team/groups/[teamId]` | Team | nav |
| `/team/groups` | Team | nav |
| `/team` | Team | nav |
| `/team/people` | Team | nav |
| `/team/performance` | Team | nav |
| `/team/profiles/[profileId]` | Team | nav |
| `/team/profiles` | Team | nav |
| `/team/tasks` | Team | nav |
| `/upwork/[id]` | Sales | nav |
| `/upwork/new` | Sales | nav |
| `/upwork` | Sales | nav |
| `/workspace/[revenueIdentityId]` | Admin | nav |

Plus non-app routes: `(landing)/`, `/onboarding`, `/inbox-fixture` (QA fixture),
and 280 API route handlers.

## 3. Runtime findings (production, 2026-12-01)

| # | Report | Reality | Verdict |
|---|---|---|---|
| F1 | "no option in admin panel" | Sidebar renders **Admin** for Aneeb with Team Command, Activity History, Control Center, People & Roles, Work Setup, Channels, Handoffs, Revenue Intelligence, System / Quality. `/admin/command-center` shows a populated team operating table (6 people, 139 assigned, 344 unallocated). | **Not a code defect.** Most likely a stale client bundle — a hard reload is required. Hardening added anyway (F3). |
| F2 | "content section no option to switch profiles or personas" | Studio rendered the persona name in the header meta but the `<select>` was gated on `personas.length > 1`. Aneeb has exactly 1 persona, so the control never appeared. No profile/channel switcher either. | **Real defect — fixed.** |
| F3 | Owner flag not bootstrapped | `window.__RELAY_AUTH_CONTEXT__` carried only `isAdmin`/`isManager`; consumers could not distinguish OWNER. | **Latent gap — fixed.** |

## 4. Information architecture (proposal, already largely implemented)

Canonical primary domains: Home · Sales · Jobs · Inbox · Work · Team · Content ·
Insights · Settings · Admin. Secondary rail is contextual per domain. This is
already the shipped contract (`NAV_DOMAINS`, enforced by
`tests/relay-shell-nav.test.ts`), so the sprint's IA work is **verification and
gap-closing**, not a re-structure.

### 4.1 Orphan routes and decisions

| Route | Decision |
|---|---|
| `/home` | Keep — permanent redirect to `/dashboard`. |
| `/relay` | Keep — permanent redirect to `/chats`. |
| `/relay/persona-daily` | Keep — permanent redirect to `/content`. |
| `/rep/assigned-profiles` | Keep — permanent redirect to `/dashboard`. |
| `/qa-v4` | Keep — QA fixture, `notFound()` unless `QA_FIXTURE=1`. |
| `/activate` | **Action:** real page with no nav entry. Add to Settings secondary (billing/plan) or remove if superseded. Not changed in this pass — needs product decision. |

### 4.2 Redirect map (before → after)

Already configured in `next.config.ts`:

| Before | After |
|---|---|
| `/conversations` | `/chats` |
| `/usage` | `/dashboard` |
| `/find-jobs` | `/upwork` |
| `/resume/generate` | `/content` |
| `/admin/revenue-identities` | `/profile-intelligence?tab=identities` |
| `/team/coverage` | `/team` |
| `/team/workload` | `/team/people` |
| `/team/activity` | `/reports/activity` |
| `/team/targets` | `/team/performance?view=targets` |
| `/inbound` | `/chats?view=waiting_me` |

## 5. Fixes in this pass

1. **Studio persona switcher always available** when the rep has ≥1 persona, plus
   a **New identity** action linking to the existing `/content/new` wizard, and
   the canonical **Working profile** switcher (revenue identity / channel) in the
   Studio header. (`studio-home.tsx`, `content/page.tsx`)
2. **Owner bootstrap**: `isOwner` is now injected into
   `window.__RELAY_AUTH_CONTEXT__`. (`layout.tsx`)
3. **Navigation contract test** asserting an OWNER sees Team Command and Activity
   History under Admin. (`tests/relay-shell-nav.test.ts`)

## 6. Proposed module workspaces (not yet built)

Each row is one dedicated PR with its own data contract and Playwright proof.

| Module | Canonical surface | Consolidate into it | Keep as detail |
|---|---|---|---|
| Team & People | `/team` (Today), `/team/people`, `/team/profiles` | `/admin/people` (roles read-only mirror), `/manage-profiles`, `/profiles` | `/team/[repId]` |
| Work Setup | `/admin/targets` | `/admin/channels` (catalog), `/team/tasks` | daily-target detail |
| Leads & Inbox | `/leads`, `/chats` | `/prospect` (analyzer) | `/leads/[id]`, `/accounts/[company]` |
| Jobs & Upwork | `/jobs`, `/upwork` | `/admin/dataset`, `/upwork/new` | `/jobs/[id]`, `/upwork/[id]` |
| Projects & Tasks | `/tasks` (+ views) | `/team/tasks` | — |
| Studio | `/content` + Ideas/Drafts/Growth tabs | `/content-v2/*` (legacy), `/studio/post-detail` | `/content/[id]` |
| Reports | `/reports/*`, `/performance` | `/admin/ai-usage` | — |

### 6.1 Toolkit plan (only where canonical data exists)

- Global search: extend the existing command palette to index reps, leads,
  profiles and jobs via the existing list APIs.
- Saved views / column customization: already partially present (`/saved-views`);
  expose on the team operating table.
- Bulk selection/actions: only on `/admin/command-center` rows, using the
  canonical assignment service.
- Notification center: already shipped; needs an "actionable" filter.

## 7. Deliberately not done

- No deletions of working functionality; `/activate` left in place pending a
  product decision.
- No migration, no permission model change, no new ledger/metric.
- The remaining redesign sections (module-level workspace redesign, global search
  toolkit, bulk actions) are **not** executed in this pass; they need a dedicated
  PR per module with its own verification, and doing them blind would risk the
  production app.
