# Relay V13 — Comprehensive Product Experience Audit (Agent 8)

Baseline: `27d5ab3a` on branch `v13-a8`.
Scope: shell, operations, jobs, admin health/system, notifications, studio drafts,
not-found, deploy banner, and their navigation/tests. Everything else was read-only.

## Coverage

- **Method:** static + component audit, route/RLS cross-checks, resolver unit tests.
- **Browser audit:** not performed. Port 3000 is held by the main repository's
  `next-server` (cwd `/Users/mac/Desktop/products/scout`), not this worktree, and
  per instruction no second dev server was started. No browser-automation tool is
  available in this harness. Mobile conclusions are from responsive class analysis
  (`<768px` breakpoints), not device emulation.
- **DB:** not queried; login seeds were not exercised without a running worktree server.
- **Deep read-only inspection:** lead detail tabs (to trace intervention links), team
  rep page (anchors/tabs), settings (account/preferences destinations), nav resolvers.
  Other read-only surfaces were scanned by link/route cross-check, not exhaustively.

## Defect table

| # | Surface | Defect | Severity | Status | Evidence |
|---|---------|--------|----------|--------|----------|
| 1 | Header / profile switcher | Menu never closed on outside click or `Escape`; no `aria-haspopup`. Inconsistent with the two sibling menus. | P1 | **Fixed** | `src/components/shell/profile-switcher.tsx:44-63,72` |
| 2 | Header / account menu | “Account” and “Preferences” both linked to `/settings` (settings has no preferences route). Duplicate control. | P1 | **Fixed** | `src/components/shell/user-menu.tsx:128` (Preferences removed) |
| 3 | Operations / intervention menu | “Reassign lead” and “Change sender profile” both linked to `/leads/<id>?tab=owner`; the lead page has no `owner` tab, so both fell back to Overview. Dead + duplicate. | P1 | **Fixed** | `src/components/operations/intervention-menu.tsx:77-84` |
| 4 | Operations / people table (mobile card) | “Open plan” linked to `/team/<rep>#responsibilities`; no such anchor exists (`team/[repId]/page.tsx` only defines `#notes`). Duplicate of “Open”. | P1 | **Fixed** | `src/components/operations/people-table.tsx:187-206` |
| 5 | Jobs workspace | Header control row (`Add job`, search, profile select) had no `flex-wrap`; overflows below 768px. | P1 | **Fixed** | `src/components/jobs/jobs-workspace.tsx:347` |
| 6 | Job detail | Documents toolbar (2 selects + 3 buttons) had no `flex-wrap`; overflows below 768px. | P1 | **Fixed** | `src/components/jobs/job-detail.tsx:433-435` |
| 7 | Admin / release health | `computeHealth` returning `null` without throwing rendered the header only — a blank body with no error/empty state. | P1 | **Fixed** | `src/app/(app)/admin/health/page.tsx:71` |
| 8 | Deploy banner | Dismissing a failed deploy set `idle`, but the next poll (≤4s) re-showed it. | P1 | **Fixed** | `src/components/deploy-status-banner.tsx:29,68,79` |
| 9 | Studio / new draft | Unreachable `return <PostWorkspace/>` plus wasted `generateVisualConcept` work after `redirect()`. Dead code. | P2 | **Fixed** | `src/app/studio/drafts/new/page.tsx:76` |
| 10 | Job detail / screening answers | Error was warning-coloured with no recovery action. | P2 | **Fixed** | `src/components/jobs/screening-answers.tsx:36-53` |
| 11 | Jobs workspace | Empty state promised “Saved jobs persist across refreshes” but no Saved view is reachable. | P2 | **Fixed** | `src/components/jobs/jobs-workspace.tsx:528` |
| 12 | Leads (read-only) | `LEAD_TABS = ['conversation','tasks','activity']` has no `owner`; any `?tab=owner` deep link silently becomes Overview. Root cause of #3's original href. | P1 | **Routed** | `src/app/(app)/leads/[id]/page.tsx:20` |
| 13 | Leads (read-only) | “Change owner” menu item links to `/leads/<id>?tab=owner` (dead tab, same as #12). | P1 | **Routed** | `src/components/leads/leads-table.tsx:263` |
| 14 | Jobs / IA | `VIEWS` omits `applications`/`documents`, so `/jobs?view=applications|documents` falls back to Ready Today; `ApplicationsView`/`DocumentsView` are unreachable and the page comment claiming they stay valid deep links is false. | P2 | **Routed** | `src/app/(app)/jobs/page.tsx:12`, `src/components/jobs/jobs-workspace.tsx:513-516,677-789` |
| 15 | Job detail / screening | “Needs your answer” rows expose no answer affordance; `GET /api/jobs/[id]/screening` is read-only and nothing persists an answer. Dead end. Needs product + backend. | P1 | **Routed** | `src/components/jobs/screening-answers.tsx:60-63`, `src/app/api/jobs/[id]/screening/route.ts` |
| 16 | Jobs cards / detail | `Apply` / “Open official application” disabled with no explanation; `disabled:pointer-events-none` suppresses any tooltip, so keyboard/AT users cannot learn why. | P2 | Reported (accepted) | `src/components/jobs/jobs-workspace.tsx:659`, `src/components/jobs/job-detail.tsx:325` |
| 17 | Admin / release health | Provider discovery panel renders no empty state when `providerHealth` is empty. | P2 | Reported (accepted) | `src/app/(app)/admin/health/page.tsx:105-141` |
| 18 | Job detail | `changeProfile` does a full `window.location.href` reload, then fires a redundant `loadDocumentsFor` fetch and dead `setState` calls. | P2 | Reported (accepted) | `src/components/jobs/job-detail.tsx:129-145` |

No P0 confirmed.

## Fixes applied (all in owned files, smallest diff)

| Defect | File:line | Change |
|--------|-----------|--------|
| 1 | `src/components/shell/profile-switcher.tsx:44-63,67,72` | Added outside-click + `Escape` effect and `aria-haspopup="menu"`, matching `user-menu`/`global-create-menu`. |
| 2 | `src/components/shell/user-menu.tsx:150-158` | Removed the duplicate “Preferences” item (and its icon import). |
| 3 | `src/components/operations/intervention-menu.tsx:77-84` | Replaced the two dead `?tab=owner` items with one working “Open lead” destination; corrected the doc comment. |
| 4 | `src/components/operations/people-table.tsx:187-192` | Removed the dead `#responsibilities` “Open plan” button. |
| 5 | `src/components/jobs/jobs-workspace.tsx:347` | `flex items-center` → `flex flex-wrap items-center`. |
| 6 | `src/components/jobs/job-detail.tsx:433,435` | Added `flex-wrap` to the documents header and toolbar. |
| 7 | `src/app/(app)/admin/health/page.tsx:71` | `loadError \|\| !report` now renders the existing `EmptyNote`. |
| 8 | `src/components/deploy-status-banner.tsx:29,66-80` | Dismissal stored in state keyed by `sha:startedAt`, so the next poll cannot resurrect it; corrected the stale “confirms briefly and fades” comment. |
| 9 | `src/app/studio/drafts/new/page.tsx:1-4,72-76` | Deleted the unreachable `PostWorkspace` return and unused `generateVisualConcept`/`PostWorkspace` imports. |
| 10 | `src/components/jobs/screening-answers.tsx:17,33,36-53` | Error now `role="alert"` + danger colour with a working “Try again” (reload counter in the effect deps). |
| 11 | `src/components/jobs/jobs-workspace.tsx:528` | Dropped the misleading Saved-view claim. |

## Tests

Added `tests/relay-v13-ux-navigation.test.ts` (pure logic only):
owned-surface domain resolution, single-active guards, `pageOwnsSubNav`,
jobs view rail resolution (incl. admin-only Sources), mobile More-sheet gating,
Global Create role gating/destination shape, notification dead-link fallback.

Run: `npx vitest run tests/relay-v13-ux-navigation.test.ts tests/relay-shell-nav.test.ts
tests/relay-ux-2026-10-25.test.ts tests/qa-rqa-session3-nav.test.ts tests/content-studio.test.ts
tests/job-screening.test.ts tests/studio-draft-revisions.test.ts tests/v101-ux-accounts.test.ts
tests/v102-conversation-ux.test.ts tests/task-ux-contracts.test.ts`
→ **10 files, 157 tests passed.** `npx tsc --noEmit` clean. ESLint: 0 errors
(5 pre-existing `window.location.href` warnings in `job-detail.tsx` / `jobs-workspace.tsx`).

## Verified clean (audited, no defect)

`global-create-menu`, `accounts-table`, `assign-task-button`, `conversation-table`,
`mark-all-read-button`, `notes-panel`, `notification-open-link`, `ops-filters`,
`ops-primitives`, `performance-views`, `request-update-button`, `saved-views-menu`,
`task-board`, `team-trend-chart`, `work-setup`, `notifications/page`,
`admin/system/page`, `studio/drafts/[id]`, `not-found`. No dead internal links found
in any owned file (all `href`/`push` targets matched the app route table).

## Blockers

- No browser/device verification (port 3000 owned by another repo; no browser tool).
- Screening answers (#15) cannot be fixed honestly without a persistence endpoint +
  table; routed.
- Lead owner tab (#12/#13) is a read-only surface; routed to the leads owner.
