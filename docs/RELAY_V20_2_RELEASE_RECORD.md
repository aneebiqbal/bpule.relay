# RELAY V20.2 — consolidated release record

Branch `release/v20-integration` · candidate SHA `8197e6b1` ·
certified `origin/main` `6c243ef4` (unchanged) · production `883f497d` (unchanged).

This record consolidates the work completed on top of the accepted V20 P0 and
channel-foundation checkpoints (`38b329e8`, `76a104dd`, `e55cce89`, `603710e4`).

## Implemented functionality

| # | Commit | What |
|---|---|---|
| C1 | `6e292beb` | Safe assignment removal: real dependency preview, unstarted/history/commitments classification, transactional end/delete that never writes `daily_accountability` |
| C2 | `8197e6b1` | Bulk end/delete with affected-record preview and explicit partial results |
| D6 | `55dc367f` | Confirmed Direct Apply submissions credit the canonical ledger exactly once; preparation never counts |
| 9 | `15480eae` | Channel registry propagated through Team, Employee 360, Profile 360, Work Setup, Performance and the drawer (SSR-safe context, not an effect-only mirror) |
| D5 | pre-existing | Universal Record Work already existed (`RepCompletionButton` → `/api/accountability/event` → `record_activity_event`); preserved and exercised |
| 1B/3 | `e55cce89`, `603710e4` | Shared-obligation lanes; channel rename/edit/archive |

New surfaces:

- `src/lib/operations/assignment-admin.ts` — `previewAssignmentRemoval`,
  `listAssignmentRemovalsForRep`, `classifyRemoval` (pure), `removeAssignment`.
- `src/app/api/admin/assignments/removal/route.ts` — admin-only GET/POST.
- `QuickAssignDrawer` **Manage / remove** tab (single + bulk, preview, confirm).
- `src/components/ui/channel-label-registry.tsx` + `ChannelBadge channelId`.

## Confirmed defects resolved

1. **A configured channel could render as "Other" on management surfaces.** The
   label mirror was populated in an effect, so server-rendered badges fell back
   to the enum; and several loaders dropped `channel_id`. Fixed with a
   context-provided registry + `channel_id` carried by the canonical loaders.
2. **Direct Apply work was never credited.** `/api/jobs/[id]/application` wrote
   only the legacy `applications` row. A confirmed submission now calls the one
   canonical writer with a stable per-(job, profile) source id.
3. **No deletion path that respects history.** Added the classification and
   transaction; `daily_accountability` is never written or deleted.

## Actual browser journeys (real PostgreSQL, real Better Auth sessions)

| Journey | Result |
|---|---|
| A — representative assignment visibility | PASS |
| B — admin channel authority + propagation (Team, Employee 360, Profile 360, Rep Today) | PASS |
| C — safe removal: preview, delete guard, bulk delete, end, rep sync | PASS |
| D — Direct Apply: prepare ≠ submit, submit counts once, duplicate idempotent, reply neutral | PASS |

Harnesses: `scripts/qa/v20-scenario-{a,b,c,d}-{fixtures,browser}.mjs`, isolated
id ranges with `--clean`. Fixtures cleaned; no SQL is used to simulate the
workflow under test.

## Cross-surface reconciliation

- Rep Today lanes reuse `targetSummary.byIdentity`; Team/Profile 360 reuse
  `loadDailyPlanProgress`; Performance reuses `buildRepEligibleLanes`. No new
  number authority.
- Scenario B observes the same configured channel on Team, Employee 360,
  Profile 360 and Rep Today after a rename; the slug stays stable.
- Scenario C observes the rep's Today after delete/end with history preserved.

## Security evidence

- Removal endpoint requires `MANAGE_REVENUE_IDENTITIES` or
  `MANAGE_TEAM_TARGETS`; every query is `organization_id`-scoped.
- Hard delete is refused for a PRIMARY owner and for any assignment with
  completed records or open tasks (HTTP 409).
- Direct Apply crediting re-checks `isRevenueIdentityAssignedToRep` and uses a
  stable source id (exactly-once).
- Transaction required: a provider without one fails closed.

## Migration evidence

No new migration is required for this increment: it reuses
`identity_assignments`, `daily_target_plans`, `daily_plan_allocations`,
`schedule_overrides`, `daily_accountability`, `assigned_tasks`,
`coverage_events`. Latest applied migration remains
`20261241000000_v20_channel_library_templates.sql`.

## Full regression results

| Gate | Result |
|---|---|
| `tsc --noEmit` | pass |
| `eslint` (changed files) | 0 errors |
| `qa:contracts` | 80 pass |
| Full unit suite | 8202 pass, 70 skipped, 3 failed — **all 3 fail identically at the baseline `603710e4`** (`daily-actions-contracts`, `v142-today-command-center`, `rep-day-surface`; `project.ts:220` reads `profile.channelNames[0]`, untouched here). The heavy `intelligence-v2-benchmark` passes in isolation (21/21). |
| `next build` | pass |
| Browser A–D | PASS |

## Final release SHA and owner action

Candidate: `8197e6b1` (full SHA `8197e6b1…`, run `git rev-parse HEAD`).

Deploy remains owner-gated. `Deploy Relay` requires a human dispatch with
`confirm_production_release = "I APPROVE"` and the release-gate certification of
the exact SHA. Production is still `883f497d`; nothing was deployed and `main`
was not modified.

## Remaining genuine external blockers / not done

- Owner dispatch + production DDL/VPS secrets (external).
- Work templates as saved, customizable objects (the channel registry's default
  activity packs + Quick Assign already apply them; no new template store).
- AI-assisted channel configuration (optional; not built).
- Fiverr / Contra dedicated operational workflows (channels are configurable
  and recordable through the generic manual path; no platform API access).
- Profile-optimization assignment from Profile 360 (assignable as a generic
  task/requirement; no dedicated optimization surface).
- Independent security/RLS audit and the full release-gate certification.
