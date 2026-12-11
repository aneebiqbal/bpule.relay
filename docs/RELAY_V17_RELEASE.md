# Relay V17 — Production Experience & Operational Closure

Baseline: production `f72b8ced95e6886059d419705204d6d70158f532`, `main`
`1094e59c`. No new version, no new dashboard, no new management architecture.

**Production SHA:** `77490440789dd6c2ab155f2744ba8409785630d7`
(`/api/deploy-status=live`). Deploy run `48875609141`: `v13-preflight: OK`,
`applied=0 skipped=265 failed=0`, `missingMigrations: []`.

Note: the owner pushed and deployed three commits during this window
(`2bc550bb`, `0cf1d71e`, `f8360b10`) plus `1094e59c`. All V17 work was rebased
onto that tip and merged with no lost changes.

## Production certification (read-only, authenticated, 1440 + 375)

`scripts/qa/v17-production-certify.mjs` against `https://relay.bpulse.dev` at
`77490440`: **20 passed, 6 gated, 0 failed, 2 skipped**; zero page errors and
zero horizontal overflow.

Certified: Team People (5 roster rows), Profiles (8 cards), Work (18 rows),
target editor (7 inputs), schedule editor (14 day buttons = 2 channels × 7),
task progress (86 rows), manager follow-up (both composers), Today owner brief
(4 of 5 need attention · 11 overdue · 0 blocked), `/api/version` and
`/api/deploy-status` pinned to the live SHA.

Gated (capability, read-only render still passes): profile detail, channel
management, backup coverage — the authorized manager account lacks
`MANAGE_REVENUE_IDENTITIES`. Skipped: Rep Today (needs a rep account).

Production vs main: **no functional difference** — the staging clone built from
the same app code passes 28/28, differing only in account capability and data
volume.

## Daily execution verification

`scripts/qa/v17-accountability.mjs` on the integrated build: **9/9 assertions
pass** — assign → rep sees → rep completes → owner sees accurate progress;
working-day schedule respected; paused activity generates no work; inactive rep
gets no assignment; backup coverage operates and restores with history;
manual vs system progress distinguishable; target edit leaves
`daily_accountability` byte-identical; overdue/blocked visible.

## Friction removed

`scripts/qa/v17-friction.mjs`: **8/8 workflows, 27 clicks, 10 writes, 5.6 s,
zero navigation away from Team** (baseline 27 clicks, 11 writes, 27.4 s, 6/8 —
the baseline could not finish assigning two activities: the second save 409'd
because `saveWorkSetup` never returned the new revision).

## Reliability backlog

`docs/RELAY_V17_BACKLOG.md` — prioritized, with exact commands, risk, rollback
and authorization per item. Two data fixes are owner-authorised but **access
blocked** from this network (the Aiven production host does not resolve; the VPS
host key is not trusted). Infrastructure items are plan-only per the owner.

## Owner actions

1. Provide production DDL access (or run the two authorized data fixes):
   `docs/RELAY_V17_BACKLOG.md` items 1–2.
2. PITR: approve one restart window + offsite destination/passphrase.
3. Eval cron: approve `RELAY_EVAL_ORGANIZATION_ID` + one pm2 restart.
4. Remove the two obsolete Vercel GitHub App integrations.
5. Authorize an owner/admin read-only account to certify the six gated surfaces
   and a rep account for Rep Today.
