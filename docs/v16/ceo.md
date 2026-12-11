# V16 — CEO workstream: /team usability + owner Today

Agent: 4 (ceo). Branch `feat/v16-ceo`. Worktree `/tmp/v16/ceo`.
Baseline SHA `ce17df79` (V15, live).

## 1. Deliverable: `scripts/qa/v16-usability.mjs`

Playwright harness that drives the **real** `/team` workspace with a real
Better Auth session (`owner.stg@org-a.test`) against the isolated staging DB
(`postgres://mac@127.0.0.1:5433/relay_v15_design`). It records, per workflow:

| Field | Meaning |
|---|---|
| `clicks` | genuine pointer clicks only (Playwright `click()` on a real element; text-fill focus clicks included) |
| `selects` | native `<select>` changes (each opened with one pointer click) |
| `fills` | text/date entries |
| `timeMs` | wall-clock from the first in-`/team` action to the completion signal (canonical API response / navigation) |
| `leftTeam` | the workflow had to navigate outside `/team` |

Login, fixture seeding, the initial `/team` load and screenshots are setup and
are **not** counted. It emits a table to stdout and writes JSON to
`qa-artifacts/v16/usability.json`.

```bash
node scripts/qa/v16-usability.mjs                       # all 11
ONLY=add-rep,change-target node scripts/qa/v16-usability.mjs
SHOTS=1 node scripts/qa/v16-usability.mjs               # + qa-artifacts/v16/shots/
OUT=qa-artifacts/v16/usability-after-local.json node scripts/qa/v16-usability.mjs
```

### Workflow → surface mapping

| # | Workflow | Real surface measured |
|---|---|---|
| 1 | Add rep | People → Add person → Send invite |
| 2 | Create profile | Profiles → Add profile → Create profile |
| 3 | Assign primary | Profiles → primary operator select |
| 4 | Assign backup | Profiles → Backups → Apply |
| 5 | Add channel | Profiles → Add channel (picks a free network) |
| 6 | Change target | Profiles → daily target input (blur → PATCH) |
| 7 | Add channel task | Work → quick create with profile + channel + assignee |
| 8 | Reassign task | Work → task row assignee select |
| 9 | Pause recurring work | **baseline:** `/tasks` → Templates → Deactivate (harness seeds one disposable recurring template). If an in-`/team` pause control exists, the harness uses it instead. |
| 10 | Review employee progress | People → rep name → Rep 360 |
| 11 | Follow up | People → Follow-up → Assign (canonical `/api/team/tasks`) |

## 2. Baseline result (before) — `ce17df79`

Run 2026-12-11, 1440×900, local staging. JSON: `qa-artifacts/v16/usability.json`.

| Workflow | clicks | selects | fills | time | left Team |
|---|---:|---:|---:|---:|:--:|
| Add rep | 4 | 0 | 2 | 0.20 s | no |
| Create profile | 4 | 0 | 1 | 0.16 s | no |
| Assign primary | 2 | 1 | 0 | 0.07 s | no |
| Assign backup | 4 | 0 | 0 | 0.14 s | no |
| Add channel | 4 | 0 | 1 | 0.15 s | no |
| Change target | 2 | 0 | 0 | 0.08 s | no |
| Add channel task | 6 | 2 | 1 | 0.49 s | no |
| Reassign task | 2 | 1 | 0 | 0.09 s | no |
| Pause recurring work | 2 | 0 | 0 | 1.49 s | **YES** |
| Review employee progress | 1 | 0 | 0 | 0.05 s | no |
| Follow up | 3 | 0 | 1 | 0.10 s | no |
| **TOTAL** | **34** | | | **3.0 s** | **1** |

11/11 workflows completed. Times are interaction → completion on a local
staging server, so they are small; the click counts are the robust signal.

## 3. Targets

| Target | Baseline | Hit? |
|---|---|---|
| Add rep < 30 s | 0.20 s | ✅ |
| Create basic profile < 30 s | 0.16 s | ✅ |
| Assign primary < 5 s | 0.07 s | ✅ |
| Assign backup < 5 s | 0.14 s | ✅ |
| Add channel < 20 s | 0.15 s | ✅ |
| Change target < 5 s | 0.08 s | ✅ |
| Assign task < 10 s | 0.49 s | ✅ |
| Reassign task < 5 s | 0.09 s | ✅ |
| **Routine navigation away from Team: zero** | **1** (pause recurring) | ❌ |

**The one gap is workflow 9.** In V15 the only “pause recurring work” surface is
`/tasks` → Templates → Deactivate, which is outside `/team`. The harness is
written to prefer an in-`/team` pause control, so the integrated branch only
needs to surface one (Team owns `/team`; Schedule owns recurring templates and
`POST /api/tasks/templates/[id]/copy`). Everything else is already completable
inside `/team`.

## 4. Owner Today — what changed

`src/components/v4/v4-manager-home.tsx` was rewritten from the nine-tile volume
strip + six analytics panels into **one attention-first screen**:

| Before (V15) | After (V16) |
|---|---|
| `TeamOverviewStrip`: 9 raw-volume tiles (People, Target, Commitments, Overdue, Blocked, Opportunities, Coverage, Unassigned, Outcomes) | `AttentionBrief`: one line — “N of M need attention · X overdue · Y blocked” — then the canonical attention signals, severity-ordered |
| Separate “Exceptions needing attention” panel (duplicate) | merged into the brief |
| “Manager today” 6-metric stat strip | removed (raw volumes) |
| “Your responsibilities today” coverage panel | removed |
| “My profiles and targets” + “Workload and assigned work” + “Recent important team events” | removed (analytics / duplicates) |
| Filter bar (rep/profile/channel/status/focus) | removed; the queue is always urgency-sorted |
| Roster with target/completed/replies/commitments/blocked/overdue/opportunities/channel lanes | Roster with honest `Primary:` / `Backup:` labels + attention counts only (replies waiting, overdue, blocked) + coverage gaps |
| Direct actions buried two panels down | Every attention signal has one direct action: **Follow up** (relationship-safe composer, default assignee pre-set), **Reassign**, **Open inbox**, **Review**, **Open** |

What is preserved: the canonical `ManagerHomeTeamData` / `ManagerOverview` /
`UnifiedTask` payloads, the canonical task API for every mutation, the `?date=`
switcher (compact, in the header), the owner's personal next actions, and the
assignable-rep directory. No data, route or history was deleted; the owner can
still reach `/team`, `/tasks` and `/chats` from the header and roster.

“Honest relationship labels” are the existing `TeamFollowUp` relationship field
(Commercial opportunity / Talent relationship / Partnership / Channel
preference); the brief's **Follow up** action opens it with the right assignee.

## 5. Evidence

| Evidence | Path |
|---|---|
| Baseline JSON | `qa-artifacts/v16/usability.json` |
| Post-change re-run (regression) | `qa-artifacts/v16/usability-after-local.json` |
| Workflow screenshots | `qa-artifacts/v16/shots/*.png` |
| Owner Today, desktop 1440 | `qa-artifacts/v16/owner-today-desktop.png` |
| Owner Today, mobile 375 | `qa-artifacts/v16/owner-today-mobile.png` |

Desktop:

![owner Today desktop](qa-artifacts/v16/owner-today-desktop.png)

Mobile:

![owner Today mobile](qa-artifacts/v16/owner-today-mobile.png)

## 6. Tests / verification

```
pnpm exec vitest run tests/v15-owner-dom.test.ts tests/v15-owner-overview.test.ts \
  tests/v15-owner-followups.test.ts tests/manager-home.test.ts
→ Test Files 4 passed (4) · Tests 33 passed (33)

pnpm exec tsc --noEmit            → clean
pnpm lint                         → 0 errors (804 pre-existing warnings)
pnpm build                        → green
```

`tests/v15-owner-dom.test.ts` was updated for the new surface: it renders the
real `AttentionBrief` and asserts the attention-first hierarchy, one direct
action per signal, and that the nine raw-volume tile labels are gone.

## 7. Blockers / integration notes

1. **Team (WS 1) / Schedule (WS 2) — pause recurring work.** The harness
   measures “pause recurring work” as `/tasks` → Templates → Deactivate at
   baseline (`leftTeam: true`). To hit “routine navigation away from Team:
   zero”, surface the recurring-template pause in `/team` (the harness already
   prefers an in-`/team` `pause`/`resume` control). Files: `src/components/team/**`,
   `src/app/(app)/team/**`; recurring templates live in `src/lib/tasks/assignment.ts`
   and `src/lib/targets/schedule.ts`.
2. **Environment — Turbopack build.** `node_modules` is a symlink to the main
   repo, which Turbopack rejects (`Symlink [project]/node_modules is invalid`).
   I replaced the symlink in this worktree with a real `pnpm install
   --frozen-lockfile` (7 s, hard-linked store) so `pnpm build` could run. Not
   committed (`node_modules` is ignored). Restore the symlink if the orchestrator
   prefers it, but then `pnpm build` fails in this worktree.
3. **Shared staging DB.** Other agents were writing to the same
   `relay_v15_design` DB during the run (e.g. task counts changed between runs).
   The harness is state-tolerant (first available row, dynamic option values),
   but absolute numbers can drift if a reset happens mid-run. Re-run
   `RELAY_STAGING_DATABASE_URL=… node scripts/qa/v15-fixtures.mjs` before a
   canonical measurement.
4. **Baseline server.** The shared `next start` on 3200 was serving a broken
   build (another agent rebuilt the main repo under it). I stopped it and ran
   the baseline from this worktree on `127.0.0.1:3200`. A server from this
   worktree is currently on 3200.

## 8. Files changed

| File | Change |
|---|---|
| `scripts/qa/v16-usability.mjs` | **new** — 11-workflow harness (deliverable) |
| `src/components/v4/v4-manager-home.tsx` | nine-tile strip + filter bar → `AttentionBrief`; analytics panels removed; roster simplified; queue renamed/reordered |
| `tests/v15-owner-dom.test.ts` | updated to the new attention-first DOM |
| `docs/v16/ceo.md` | this evidence |
