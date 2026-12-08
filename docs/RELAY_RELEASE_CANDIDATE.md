# Relay V10.3 — Release Candidate

- **Candidate SHA:** `be4e424d150b28b8679468c9f045474a45a57f82`
- **Branch / PR:** `feat/relay-v102-production-regression` / PR #99 (OPEN, MERGEABLE, UNSTABLE)
- **Tree:** `21523dbe8be5fa83322a58c5f7acf541446de2a4`
- **Production baseline (remote `main`):** `0fb591b11579f529448b5ef6215be9a669f5125a` (merge of #94), tree `2924f5f69d48e468d8fc3fe0e879780244eb6425`
- **Prepared:** 2026-12-09. Read-only git/gh analysis; nothing merged, pushed, or deployed.

---

## 1. Ancestry proof — the stack is linear

`git merge-base --is-ancestor` passes for every link, and each branch's merge-base with the next is exactly the previous branch head (direct parent stack):

| #95 `abd0ee6f` | #96 `40a57e49` | #97 `29495fd9` | #98 `6d3d5cf9` | #99 `be4e424d` |
|---|---|---|---|---|
| ← based on #94 head `cec66dd0` | ← based on #95 head `abd0ee6f` | ← based on #96 head `40a57e49` | ← based on #97 head `29495fd9` | ← based on #98 head `6d3d5cf9` |

```
merge-base(abd0ee6f, cec66dd0) = cec66dd0   (#95 ⊂ #94 line)
merge-base(40a57e49, abd0ee6f) = abd0ee6f   (#96 ⊂ #95)
merge-base(29495fd9, 40a57e49) = 40a57e49   (#97 ⊂ #96)
merge-base(6d3d5cf9, 29495fd9) = 29495fd9   (#98 ⊂ #97)
merge-base(be4e424d, 6d3d5cf9) = 6d3d5cf9   (#99 ⊂ #98)
```

PR head SHAs equal the local branch tips for all of #95–#99.

## 2. Missing-change check — nothing accepted is dropped

- `main..HEAD` = **42 commits** = 8 (from #93/#94) + 34 (the #95–#99 stack).
- Every accepted PR head is an ancestor of HEAD: #93 `fb03a423`, #94 `cec66dd0`, #95 `abd0ee6f`, #96 `40a57e49`, #97 `29495fd9`, #98 `6d3d5cf9`, #99 `be4e424d`.
- **Production `main` tree == `cec66dd0` tree** (`2924f5f6…`), and `cec66dd0` is an ancestor of HEAD → HEAD contains 100% of production `main`.
- All files changed by #93–#98 exist at HEAD (0 missing, checked path-by-path).
- **Ref caveat:** the local `main` / `origin/main` refs are stale at `80e874a0` (2 merge commits behind remote `main` `0fb591b`). Remote `main` is the true production baseline.

## 3. Delta

| Baseline | Files | Insertions | Deletions |
|---|---|---|---|
| remote `main` `0fb591b` (production) | 208 | +31,481 | −293 |
| local `main` `80e874a0` (stale ref) | 251 | +35,259 | −377 |

Local `git numstat` is authoritative; the GitHub compare API reports `0` additions for large added files, so its per-file sums are not usable for large diffs.

**Migrations added by the stack (16 new + 1 byte-identical rename):**

- Rename `20261208120000_per_channel_responsibility.sql` → `20261208130000_…` — same blob `1c23061b`, fully idempotent (`if not exists`). The runner keys on the version prefix, so it will record the new version as a no-op. Safe.
- New: `20261209120000_bd_training_program`, `20261210000000_v9_company_knowledge`, `20261210010000_v9_opportunity_dossiers`, `20261210020000_v9_relay_brain`, `20261211000000_v10_training_curriculum`, `20261211010000_v10_upwork_application_unique`, `20261211020000_v10_executive_brief`, `20261211030000_v10f_dossier_research`, `20261211040000_v10_discovery_sources`, `20261212000000_v101_commercial_outcomes`, `20261212010000_v101_discovery_quality`, `20261212020000_v101_daily_cycle`, `20261212030000_v101_outcomes_stage_taxonomy`, `20261212040000_v101_revision_org_created_idx`, `20261212050000_v101_accounts`, `20261213000000_v102_sender_confirmation`.

## 4. Check state per PR

| PR | State | lint-typecheck-build | test | rls-adversarial | release-gate | Vercel (2 projects) |
|---|---|---|---|---|---|---|
| #93 | MERGED | pass | pass | pass | pass | fail — account blocked |
| #94 | MERGED | pass | pass | pass | pass | fail — account blocked |
| #95 | OPEN | pass | **FAIL** | pass | **FAIL** | fail — account blocked |
| #96 | OPEN | pass | pass | pass | pass | fail — account blocked |
| #97 | OPEN | pass | pass | pass | pass | fail — account blocked |
| #98 | OPEN | pass | pass | pass | pass | fail — account blocked |
| #99 | OPEN | pass | pass | pass | pass | fail — account blocked |

- **#99 (candidate) CI run:** `48091454587` on `be4e424d`, all four jobs `success`.
- **#95 is the only red CI**, and it is stale-branch red, not a candidate defect. On its standalone head, 4 contract tests fail because V8.1 added `/team/training` and the training components before the contracts were updated (`team-operating-contracts`, `relay-stabilization-phase4-6` route-proxy coverage, `theme-token-contrast-contracts`, `operations-workspace`). Fixed by `7baaa287` ("V9 quality contracts") in #96; #96–#99 are green.
- **Vercel** reports "Account is blocked" for both projects on every PR, including the merged #93/#94 — an account-level block, not a code signal. The repo dropped Vercel in `80e874a0`; production deploys through `deploy.yml` → VPS.
- `main` is **not protected**; all open PRs are `MERGEABLE` / `UNSTABLE`, so the failing checks do not block a merge.

## 5. Exact merge order

**#95 → #96 → #97 → #98 → #99** (each stacked on the previous; see §1). Merge in this order; #96 clears #95's transient red.

Shortcut: **#99 alone is a superset of #95–#98 and is green**, so merging only #99 brings the same tree in one step. Use the stack order only if per-PR merge records are wanted.

## 6. Owner actions to release

1. **Merge** #95, #96, #97, #98, #99 into `main` in that order (or merge #99 only). No branch protection; `UNSTABLE` does not block.
2. **Confirm** `main` CI is green and `main` contains the candidate tree.
3. **Deploy:** Actions → "Deploy Relay" → Run workflow with `confirm_production_release` = `I APPROVE` and `release_sha` = `be4e424d150b28b8679468c9f045474a45a57f82` (or the merged `main` tip). `deploy/activate.sh` applies the 16 new migrations (requires `RELAY_DDL_DATABASE_URL`), switches `relay-current`, restarts pm2, health-checks `/login`, and auto-rolls back on failure.
4. **Verify** `/api/deploy-status` = `live` and `/login` returns 200.
5. **Vercel:** remove or ignore the two blocked Vercel status checks — not a release blocker.
6. **Rollback:** dispatch "Deploy Relay" with `release_sha` = last known-good release SHA.

## 7. Risks / notes

- Local `main` ref is stale (`80e874a0`); use remote `main` `0fb591b` as the production baseline.
- #95's standalone CI is red; resolved by #96. Do not read #95's red as a candidate defect.
- Vercel account is blocked (affects all PRs, merged ones included); unrelated to this release.
- The migration rename adds one extra ledger version on deploy; the DDL is idempotent, so it is safe.
- **Working tree is dirty and changing concurrently.** At the time of writing, uncommitted edits exist in `.github/workflows/ci.yml`, `deploy/activate.sh`, `docs/RELAY_RELEASE_READINESS.md`, several `src/**` files, plus untracked `src/lib/scheduler/diagnostics.ts`, `tests/qa-relay-manager-permissions.test.ts`, `tests/v103-reliability.test.ts`. None of these are in `be4e424d`; the candidate is the committed SHA only. They look like a separate V10.3 reliability workstream — reconcile them before or after the release, do not fold them into this candidate by accident.
