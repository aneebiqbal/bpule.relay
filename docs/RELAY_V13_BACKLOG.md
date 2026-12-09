# RELAY V13 — Operational Excellence & Business Growth

Baseline: PR #102 head `27d5ab3a` (V12.3), all four CI checks green.
Production `/api/version` = `80e874a0` (V7.2); `/api/deploy-status` idle.
V12.2 merged to `main` (`505a0f8b`). Production deploy is owner-gated.

## Agent roster (wave 1 + wave 2, isolated worktrees off `27d5ab3a`)

| Agent | Mission | Worktree branch | Files |
|---|---|---|---|
| A1 | Production release closure + migration rehearsal | `v13-a1` | `scripts/release/**`, `docs/RELAY_V13_RELEASE_CLOSURE.md` |
| A2 | Communication audit + feedback intelligence | `v13-a2` | `src/lib/relay/feedback*.ts`, `src/app/api/leads/[id]/feedback/**`, manager UI |
| A3 | Latency + streaming usage + budget reconcile | `v13-a3` | `src/lib/ai/runtime/**`, `cost.ts`, `budget.ts`, benchmark harness |
| A4 | BD communication command center | `v13-a4` | Today/home/prospect/relay surfaces, queue/triage libs |
| A5 | Product marketing effectiveness | `v13-a5` | product libs/routes/UI, `brief.ts` product lines |
| A6 | Commercial opportunity effectiveness | `v13-a6` | `intelligence-v2/v3`, `job-discovery`, opportunities |
| A7 | Management + growth intelligence | `v13-a7` | revenue-intelligence, admin intelligence, reports/performance |
| A8 | Comprehensive product experience audit | `v13-a8` | shell/operations/jobs/admin-health, studio, audit doc |

## Mandatory integrated acceptance (owner: integrator)

1. Correct identity and profile ingestion.
2. Research-backed live-model message generation.
3. Natural technical conversation in Personal mode.
4. Product creation and Marketing-mode generation.
5. Product revision and stale-claim invalidation.
6. Decline and opt-out protection.
7. Human correction and manager review.
8. Feedback to coaching.
9. Qualified opportunity to Today.
10. Upwork proposal and authorized manager review.
11. Recorded commercial outcome to executive intelligence.
12. Actual AI usage and budget reconciliation.
13. Provider failure and recovery.
14. Desktop and mobile workflows.
15. Scheduler and background worker recovery.

## Communication regression protection

- Frozen V12.3 benchmark (`tests/fixtures/v123-live-heldout-cases.json`) retained; do not tune to it.
- Compact representative regression sample after communication changes.
- Larger live-model evaluations only when justified.

## Integration log

- [x] Wave 1 merged (a1, a2, a3, a5)
- [x] Wave 2 merged (a4, a6, a7, a8)
- [x] Conflicts resolved; tsc + eslint + build green
- [x] Full release suite green — **7350 passed / 0 failed / 51 skipped**
- [x] Authenticated browser acceptance desktop + mobile — **9/9 each**
- [ ] PR opened; owner merge + authorized deploy

## V13 measured results

- **Communication regression (frozen v123, 9-case paired subset vs V12.3 baseline):**
  identity/company stable at 5.00; deltas within ±1–2 (judge variance on a tiny
  subset). No systematic regression. Deterministic checks: 0 sender leaks,
  0 forbidden phrases, 0 formulaic openers.
- **Latency:** runtime generation p50 3.50 s / p95 6.36 s (target <5/<15 ✓).
  `streamDraft` end-to-end p50 6.24 s / p95 14.20 s; the gap is the quality-gate
  regeneration (4/8 cases) plus the buffered re-chunk. First token is
  full-generation + gate by design (unsafe text must not render before the gate).
- **AI cost:** real provider usage captured; `stream_options.include_usage`
  requested, character estimate labelled otherwise; partial usage settled on
  mid-stream death. Free-first default preserved.
- **Browser:** manager feedback loop (rep flag → manager approve + coaching task),
  product lifecycle (create/publish/revision/archive/promote-blocked 409),
  executive intelligence panel (cost per qualified opportunity + basis labels),
  plus V12.1–V12.3 composer/details regression.

## Owner actions (exact, stated once)

1. Merge the V13 PR.
2. Set `RELAY_SKIP_MIGRATIONS=0044,0079,0080` in `/home/deploy/apps/relay/.env.production` (never `=1`).
3. Confirm secrets `VPS_SSH_KEY`/`VPS_HOST`/`RELAY_DDL_DATABASE_URL`/`DATABASE_SSL_CA`.
4. Aiven snapshot/PITR, then `pnpm qa:release && pnpm qa:manifest`.
5. Dispatch `Deploy Relay` with `I APPROVE` + merged `main` tip; verify `/api/version.sha`.
6. Rollback: re-dispatch `release_sha=80e874a0…` + Aiven restore.

