# RELAY V20 — marketplace channel execution (workstream D7 / E)

Checkpoint on `release/v20-integration`. Preserves the certified baseline and
the earlier V20 increments.

## What changed

**Fiverr / Contra work is assignable and executable end to end.**

- `QuickAssignDrawer` now resolves the selected identity's activities from the
  canonical catalog (`channel_id` first, legacy enum presets as fallback), so a
  configured marketplace channel offers its real activities — "Gigs optimized",
  "Portfolio projects added" — with no source-code change.
- When the selected employee is made primary, they are removed from the
  operator/backup seats in the same save. Previously the drawer sent them as
  both, and the canonical writer correctly rejected it.
- `options.identities` carries `channelId`, so the drawer's channel selector
  names a configured channel instead of "Other".
- The rep's "Log a completion" list uses the canonical activity label
  (`data.activityLabels`), so a custom channel reads "Gigs optimized", not
  `gig_optimized`.
- Team's channel-plan row names the configured channel and no longer prints the
  raw legacy enum.

**Schema fix — two configured channels on one person.**

`supabase/migrations/20261242000000_v20_channel_identity_unique.sql` rebuilds
`ri_one_active_person_channel_idx` on
`(person_key, coalesce(channel_id::text, channel))`. The old key used only the
legacy enum, so Fiverr and Contra (both legacy `other`) could not coexist on one
professional identity. Applied locally; no existing row can conflict.

## Acceptance scenario E — PASS (real browser, real PostgreSQL)

Fixture `scripts/qa/v20-scenario-e-fixtures.mjs` (isolated `08…` range): one
professional identity with two configured channels (Fiverr, Contra), each with a
targetable optimization activity, assigned to one representative.

Harness `scripts/qa/v20-scenario-e-browser.mjs`:

```
[scenario-e] assignFiverr: PASS     (Gigs optimized × 5 through the real drawer)
[scenario-e] assignContra: PASS     (Portfolio projects added × 3)
[scenario-e] repSeesBoth: PASS      (0 / 5 and 0 / 3, named Fiverr / Contra, no "Other")
[scenario-e] recorded: PASS         (two real "Log" clicks → 2 / 5)
[scenario-e] teamReconciles: PASS   (Team shows the same 2 done / 5)
```

Artifact: `artifacts/v20-scenario-e/rep-today-marketplaces.png`.

## Gates

| Gate | Result |
|---|---|
| `tsc --noEmit` | pass |
| `eslint` (changed files) | 0 errors |
| `qa:contracts` | 80 pass |
| rep-home / eligible-lanes / channel-library unit suite | 56 pass |
| `next build` | pass |
| Browser acceptance A, B, C, D (regression) | PASS |
| Browser acceptance E | PASS |

## Not done

- No Fiverr / Contra platform API integration (neither offers a public write
  API); work is recorded as human-verified evidence, as the registry states.
- Profile-optimization work is assignable as a generic requirement/task; there
  is no dedicated Profile 360 optimization surface with version history.
- Contra's "client replies" and Fiverr's "buyer inquiry preparation" are
  tracked activities but have no dedicated capture form.

## Reproduce

```bash
psql "$LOCAL_DB" -f supabase/migrations/20261242000000_v20_channel_identity_unique.sql
node scripts/qa/v20-scenario-e-fixtures.mjs
BASE=http://127.0.0.1:3219 node scripts/qa/v20-scenario-e-browser.mjs
node scripts/qa/v20-scenario-e-fixtures.mjs --clean
```
