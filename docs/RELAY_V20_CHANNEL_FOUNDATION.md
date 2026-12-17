# RELAY V20 — dynamic channel foundation (Workstream B)

Checkpoint on `release/v20-integration`. Preserves the certified V18.1/V19
baseline and the accepted P0 representative-visibility fix.

## What changed

**One researched channel registry.** `src/lib/execution/channel-library.ts` is
the single source of truth for what a business channel is: commercial category,
official documentation URL, verification date, eligibility, supported account
types, integration mode, restrictions, and default measurable activities. It is
data-only, so the admin workspace and every surface read the same registry.

**Templates are data, not code.** `CHANNEL_TEMPLATES` is derived from the
library. Migration `20261241000000_v20_channel_library_templates.sql` widens the
closed template vocabulary and adds the built-in `direct-apply` / `easy-apply`
system channels so the legacy enum values resolve to a canonical channel.

**Admin → Channels & Integrations is the configuration workspace.** It now
renders the available channel library with capability metadata and an Add action.
Adding a library channel creates the org-scoped channel and seeds its default
activities through `POST /api/admin/channels` — no source-code change. Creating
a fully custom channel and its activities remains supported, and a configured
channel can be renamed / edited inline (stable slug) or archived (future work
stops, history preserved).

**Configured channels never render as "Other".** `channel_id` is carried from
`revenue_identities` through the store, workspace, shell, profile cards and the
assigned-work lanes. `channelLabel` resolves a registry name before the legacy
enum fallback, and `ChannelBadge` accepts an explicit registry label. Verified
on the working-profile badge, the lane group, the execution-queue item and the
profile card.

## Acceptance scenario B — PASS (real browser, real PostgreSQL)

Fixture `scripts/qa/v20-scenario-b-fixtures.mjs` (isolated `0e…` id range):
one organization, an administrator, a representative, and a custom channel
"Partner Research" with two targetable activities, attached to an identity whose
legacy enum is `other`. Canonical plan 10, accountability 3.

Harness `scripts/qa/v20-scenario-b-browser.mjs`:

```
[scenario-b] adminChannel: PASS   (channel + activities, no Other)
[scenario-b] library: PASS        (researched Contra offered)
[scenario-b] libraryAdd: PASS     (Add seeded Portfolio projects added …)
[scenario-b] rename: PASS        (name persisted, slug partner-research unchanged)
[scenario-b] teamChannel: PASS   (Team → Profiles shows the configured name)
[scenario-b] employeeChannel: PASS (Employee 360 shows the configured name)
[scenario-b] profileChannel: PASS (Profile 360 shows the configured name)
[scenario-b] repLane: PASS        (Partner Research Renamed · 3 / 10 · 7 remaining, no Other)
[scenario-b] sharedObligations: PASS (Emails sent · Shared executable requirement · 0 / 30)
```

Artifacts: `artifacts/v20-scenario-b/admin-channels.png`,
`admin-channels-after-add.png`, `rep-today-custom-channel.png`.

## Gates

| Gate | Result |
|---|---|
| `tsc --noEmit` | pass |
| `eslint` (changed files) | 0 errors |
| channel-library + assigned-lane unit tests | 13 pass |
| rep-home / profile-card unit suite | 106 pass |
| `qa:contracts` | 80 pass |
| `next build` | pass |
| Browser acceptance A (regression) | PASS |
| Browser acceptance B | PASS |

## Shared requirements (spec 1B)

A lane with `personalTargetCount === 0` is no longer silently dropped. The
canonical target view now carries `targetable`, `laneTarget`, `allocation` and
`shared`, and the lane projection classifies each such lane:

| Reason | Meaning |
|---|---|
| `shared_requirement` | Targetable lane with more than one executable seat and no personal allocation |
| `unallocated` | Targetable lane with an explicit allocation of zero |
| `paused` | Targetable lane whose effective requirement is zero |
| `tracked_only` | Not targetable — tracked, never a requirement |
| `no_target` | Targetable but no applicable target |

These render in a separate **Shared team obligations** block with the lane
requirement as the denominator. They never enter the personal totals, so shared
work is neither hidden nor double-counted.

## Dynamic propagation sweep (spec 9)

The registry name now travels through the surfaces that manage work, not just
Rep Today:

- `ChannelLabelRegistry` (`src/components/ui/channel-label-registry.tsx`)
  publishes the catalog's channel id/slug → name map through React context. The
  previous module-level mirror was only populated in an effect, so
  server-rendered badges still fell back to "Other"; context fixes SSR too.
- `ChannelBadge` accepts `channelId` and resolves `registry[channelId]` first.
- `channelId` is selected and carried by `loadDailyPlanProgress`
  (`IdentityPlanProgress`), `buildRepEligibleLanes`, `loadTeamWorkspace`
  (`TeamProfileChannel` + `channelLabels`), `loadRepBasics` (`RepIdentity`) and
  `loadProfileOperatingModel` (`ProfileChannelModel`).
- Rendered through the registry on Team → Profiles, Employee 360, Profile 360,
  Admin → Work Setup, the channel target editor, Performance → Actual versus
  eligible, and the Quick Assign channel selector.

Browser acceptance B now asserts the configured name on Team → Profiles,
Employee 360 and Profile 360 after a rename.

## Not done

- Workstreams C–F (safe removal, bulk administration, templates, Direct Apply
  end-to-end, Contra/Fiverr adapters, profile optimization, dynamic Team /
  Profile 360 / reporting, independent security + migration audit).
- Per-surface registry labels in the access-confirmation dialog and a few
  secondary projections still read the legacy enum when no `channel_id` is
  carried; they fall back to "Other" only where a custom channel is not
  identified.

## Reproduce

```bash
psql "$LOCAL_DB" -f supabase/migrations/20261241000000_v20_channel_library_templates.sql
node scripts/qa/v20-scenario-b-fixtures.mjs
BASE=http://127.0.0.1:3219 node scripts/qa/v20-scenario-b-browser.mjs
node scripts/qa/v20-scenario-b-fixtures.mjs --clean
```
