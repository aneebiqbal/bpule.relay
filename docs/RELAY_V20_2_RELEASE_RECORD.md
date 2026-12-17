# RELAY V20.2 — consolidated release record

Branch `release/v20-integration` · **final certified main SHA `afd53999`** ·
certified `origin/main` before this release `6c243ef4` · production `883f497d`
(unchanged — deploy is owner-gated).

CI on `afd53999`: `lint-typecheck-build` success · `test` success ·
`release-gate` success (`rls-adversarial` skipped — needs Supabase secrets).

This record consolidates the work completed on top of the accepted V20 P0 and
channel-foundation checkpoints (`38b329e8`, `76a104dd`, `e55cce89`, `603710e4`).

## Implemented functionality

| # | Commit | What |
|---|---|---|
| C1 | `6e292beb` | Safe assignment removal: real dependency preview, unstarted/history/commitments classification, transactional end/delete that never writes `daily_accountability` |
| C2 | `8197e6b1` | Bulk end/delete with affected-record preview and explicit partial results |
| D6 | `55dc367f` | Confirmed Direct Apply submissions credit the canonical ledger exactly once; preparation never counts |
| 9 | `15480eae` | Channel registry propagated through Team, Employee 360, Profile 360, Work Setup, Performance and the drawer (SSR-safe context, not an effect-only mirror) |
| D7 | `5fb37da8` | Fiverr / Contra catalog activities assignable through Quick Assign; primary/operator seat fix; registry names in the completion list and Team plans |
| D5 | pre-existing | Universal Record Work already existed (`RepCompletionButton` → `/api/accountability/event` → `record_activity_event`); preserved and exercised |
| 1B/3 | `e55cce89`, `603710e4` | Shared-obligation lanes; channel rename/edit/archive |

New migration:

- `20261242000000_v20_channel_identity_unique.sql` — rebuilds the
  one-active-channel-per-person index on `(person_key, coalesce(channel_id,
  channel))` so two configured channels (Fiverr + Contra, both legacy `other`)
  can coexist on one person. Applied locally; no existing row can conflict.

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
| E — Fiverr / Contra: assign from catalog, rep sees both, record, Team reconciles | PASS |

Harnesses: `scripts/qa/v20-scenario-{a,b,c,d,e}-{fixtures,browser}.mjs`, isolated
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

One new migration: `20261242000000_v20_channel_identity_unique.sql` (next free
prefix after `20261241000000`). Applied to the local database; verified that the
scenario E fixture can apply and clean it. Production migration remains
owner-gated.

## Full regression results

| Gate | Result |
|---|---|
| `tsc --noEmit` | pass |
| `eslint` (changed files) | 0 errors |
| `qa:contracts` | 80 pass |
| Full unit suite | **8206 pass, 70 skipped, 0 fail** (the three `project.ts:220` failures are fixed — root cause: `ProfileToday.channelNames` was read unguarded after the V20 channel work added it; the projection now falls back to the canonical `channels` enum, and the three fixtures carry the field) |
| Live PostgreSQL suite (RLS / atomic transfer / seat authority / contracts) | **234 pass, 17 skipped, 0 fail** |
| `next build` | pass |
| Browser A–E | PASS |

## Final release SHA and owner action

Candidate code SHA: `afd53999` (full
`afd53999a061bdcd2ee119222bb1772b5ec36ed7`) — the exact `origin/main` SHA with
green CI. **Deploy is blocked**: `Deploy Relay` dispatch returns
`HTTP 403 Must have admin rights to Repository` for the authenticated account
(`push: false`, `admin: false`). One attempt was made; it was not retried.

Owner action: dispatch `Deploy Relay` on `aneebiqbal/bpule.relay` with
`release_sha = afd53999a061bdcd2ee119222bb1772b5ec36ed7` and
`confirm_production_release = I APPROVE`.
Link: https://github.com/aneebiqbal/bpule.relay/actions/workflows/deploy.yml

Deploy remains owner-gated. `Deploy Relay` requires a human dispatch with
`confirm_production_release = "I APPROVE"` and the release-gate certification of
the exact SHA. Production is still `883f497d`; nothing was deployed and `main`
was not modified.

## Remaining genuine external blockers / not done

- Owner dispatch + production DDL/VPS secrets (external).
- Work templates as saved, customizable objects (the channel registry's default
  activity packs + Quick Assign already apply them; no new template store).
- AI-assisted channel configuration (optional; not built).
- Fiverr / Contra have no platform API integration (neither offers a public
  write API); work is assignable and recordable as human-verified evidence, but
  there is no dedicated capture form for buyer replies / inquiry preparation.
- Profile-optimization assignment from Profile 360 (assignable as a generic
  task/requirement; no dedicated optimization surface with version history).
- Independent security/RLS audit and the full release-gate certification.
