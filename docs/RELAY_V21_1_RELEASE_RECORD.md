# RELAY V21.1 — Workspace execution, profile updates and acquisition

**Candidate branch:** `mission/v211-workspaces`
**Pushed HEAD:** `59a42b3dddeefd93ef6bad994c24b8cd4eb693ff`
**Based on:** `main` @ `8c300d7f` (growth/SEO foundation) + the certified V21 base `2e496080`
**Commits:** `60b4650d` → `59a42b3d`

## Baseline (verified, not assumed)

| Fact | Value |
|---|---|
| Local `main` before this work | `2e496080` (V21 screening/resync/freshness merge) |
| Remote `origin/main` before this work | `135373a4` |
| Production `/api/version` | `883f497deece4e61069d3d537ffceb7ce6228507` |
| Concurrent session | committed `2dae174a` (growth/SEO/marketing) to `main` mid-flight; merged here preserving it |

The four V21 commits (`1a630143`, `6f8a3529`, `48374623`, `2e496080`) are intact and
are ancestors of this branch.

## Delivered

1. **Dynamic workspace navigation** (`60b4650d`) — the sidebar derives a
   "My workspaces" group from active assigned/coverage identities
   (`workspaceNavItems`). Assigning Email or a custom channel surfaces it;
   removing the responsibility removes it. Upwork and Email lead the list.
   `/workspace/[id]` no longer resolves to the Admin domain.
2. **Complete universal workspace** (`aaf909ad`) — `/workspace/[id]` now shows
   the professional context, requirements, channel-specific execution actions,
   open tasks, recent activity and lead status counts. Custom channels fall
   back to the canonical Record work form. `listAssignedTaskRows` can scope to
   one revenue identity.
3. **Document-driven profile updates** (`a1049cf0`) — a visible "Update
   intelligence" action in Profile 360 opens the existing enrichment pipeline
   (upload/extract/diff/review/apply) with optional pasted context. Applying
   bumps the canonical revision, invalidates derived AI context and cached job
   matches through the V20.5 infrastructure.
4. **Rapid cutoff enforcement + countdown** (`be8fec4d`, `2968985f`) — the
   application route replaced the 30-day research window with the org rapid
   policy. A job provably past the cutoff is blocked unless an override is
   active or the rep attests the real submission time at/before the cutoff.
   Undated jobs stay eligible (never guessed stale). `Freshness` carries
   `minutesRemaining`; the card renders the countdown and preparation state.
5. **Direct Apply source health** (`513ee2ef`) — `listSources` joins the latest
   ingestion run and counts duplicates, quarantined records and closed
   postings. `sourceHealth()` distinguishes synced / synced-zero / partial /
   failed / never-run / disabled; Sources & Health renders the funnel, last
   result, counts and next retry.
6. **Email workspace** (`47c50f13`) — a Discover tab reuses the canonical
   contact discovery provider and the existing contact-point writer (published
   addresses with provenance and verification status, plus manual capture
   recorded as unverified). The workspace reports the separated funnel:
   discovered, qualified, prepared, approved, confirmed sent, replies, failed.
7. **Competitor research** (`87c4787b`) — one canonical table for authorized,
   manual capture of public competitor facts; `compareCompetitor()` is pure and
   deterministic, derives recommendations only from recorded facts, reports
   missing fields as evidence gaps and never implies equivalence.
   `/upwork/competitors` captures and compares against the assigned profile.

## Migration

`supabase/migrations/20261263000000_upwork_competitor_research.sql` — new table
`upwork_os_competitor_research` with RLS. Applied to `relay_local_mac` and
`relay_staging_local`. Prefix coordinated with the growth session
(`20261260000000`, `20261262000000`); no collision with `20261261000000`.

## Evidence

- `tsc --noEmit` clean; eslint 0 errors on changed files.
- Full unit suite: **8297 passed / 0 failed** (89 skipped).
- Live PostgreSQL suite: **260 passed / 0 failed** (17 skipped).
- `next build` compiles.
- New tests: `workspace-nav`, `workspace-actions`, `source-health`,
  `upwork-competitor`, plus freshness cutoff/countdown assertions in
  `upwork-revenue-os`.

## Remote certification

`main` was pushed at `a520ec4cfa226fa2efb6eae135b739a5d736f9b7`; GitHub CI run
`50335727057` on that exact SHA completed **success** (`lint-typecheck-build`
green: lint, `tsc --noEmit`, `next build`). The adversarial RLS job is skipped
without Supabase secrets, as designed.

## Owner action

Deploy is owner-gated and unchanged. Dispatch `Deploy Relay` on
`aneebiqbal/bpule.relay` with:

- `release_sha = a520ec4cfa226fa2efb6eae135b739a5d736f9b7`
- `confirm_production_release = I APPROVE`

Then verify `/api/version` equals `a520ec4c`, `/login` returns 200, the
Proposal Studio screening tab renders all three states, and the sidebar shows
the assigned channels. Production currently runs `883f497d`.
