# Relay V16 — acceptance map (27 requirements + V16 behaviours)

Baseline: production and `main` = `ce17df794d1d8d64bc4cac0557eb646a42015749` (V15, live).
Integration branch `feat/relay-v16`. This map is owned by WS 6 (release).

Evidence generator: `scripts/qa/v16-journey.mjs` (new). It keeps the original 27
step ids 1:1 and adds V16 steps 28–34 plus five security checks.

Prior evidence:

| Source | Result | Artifact |
|---|---|---|
| Original 27-step acceptance (`v15-acceptance.mjs`, V15 build) | 26/27 pass, 1 blocked (step 21 pre-owner-merge), security 4/4, 67 clicks, 121.7 s | `qa-artifacts/v15/run-2026-12-11T01-06-29-808Z/journey.json` |
| Corrected 22-step journey (`v15-journey.mjs`, V15 build) | 21/22 pass, 1/2 security on the current baseline (see regression note) | `qa-artifacts/v15/journey-*/journey.json` |

> Status: the V16 journey is written and syntax-checked. A dry run against the
> V15 baseline (no V16 code) passed **30/34 steps and 3/5 security checks**;
> the failures are the two V16-feature gaps (steps 29 and 31, expected without
> the workstream code) plus shared-staging-DB pollution (steps 26 and 30, and
> the two security checks that read the same polluted lead). Artifact:
> `qa-artifacts/v16/journey-2026-12-11T11-47-54-014Z/`. The definitive run is
> against the **integrated** `feat/relay-v16` build on a clean staging DB; the
> orchestrator attaches `qa-artifacts/v16/journey-*/journey.{json,md}`.

## The 27 original requirements

| # | Original requirement (V15 step) | V16 evidence: step + assertion | Screenshot | V15 measured evidence | Equivalence / note |
|---|---|---|---|---|---|
| 1 | Owner login | `owner-login`: real Better Auth login lands off `/login` and `/dashboard` shows `Today` | `01-owner-today.png` | pass 3.8 s | identical |
| 2 | Team workspace | `team-workspace`: `/team` shows People / Profiles / Work | `02-team.png` | pass 1.8 s | identical |
| 3 | Add BD rep | `add-bd-rep`: People → Add person opens the invite dialog; name/email/role present; **cancelled, not submitted** | `03-add-person.png` | pass 2.7 s | V16 deliberately does not submit (external email) |
| 4 | Create profile | `create-profile`: `/team/profiles?add=1` compact form; Advanced → channels; `POST /api/team/profile-onboarding` returns `profileId` + `identityIds`; row visible | `04-profile-created.png` | pass 9.4 s | compact form; creates LinkedIn / Direct Apply / Easy Apply / Upwork so the later assign/target steps have a channel (the corrected journey created a channel-less profile, so its assign steps were no-ops) |
| 5 | Assign primary | `assign-primary`: Profiles row primary select → Manager; the select value persists after refresh (canonical `/api/team/assignments`, all channels) | `05-assign-primary.png` | pass 5.4 s | inline select; the corrected journey's unscoped select could hit another `Unassigned` fixture profile |
| 6 | Assign backup | `assign-backup`: Profiles row → Backups → check A Member → Apply; `Saved` | `06-assign-backup.png` | pass 5.0 s | AssignmentDrawer checkboxes |
| 7 | Add LinkedIn | `add-linkedin`: profile → Channels → Add channel = `linkedin`; identity visible; captures `identityId` | `07-linkedin.png` | pass 2.4 s | identical |
| 8 | Add Upwork | `add-upwork`: Add channel = `upwork`; identity visible | `08-upwork.png` | pass 2.4 s | identical |
| 9 | Add Email | `add-email`: Add channel = `email`; identity visible | `09-email.png` | pass 5.2 s | identical |
| 10 | Easy Apply target 20 | `easy-apply-target`: Easy Apply → Applications input = 20; `Targets saved` | `10-easy-apply-target.png` | pass 3.9 s | Easy Apply channel created in step 4 via the canonical onboarding writer |
| 11 | Direct Apply target 10 | `direct-apply-target`: Direct Apply → Applications = 10; `Targets saved` | `11-direct-apply-target.png` | pass 4.0 s | **restored** — dropped by the corrected journey; channel created in step 4 |
| 12 | Custom daily task | `custom-tasks`: Work → Quick task → CUSTOM task for A Member; row appears | `12-custom-task.png` | pass 7.3 s | identical intent |
| 13 | Upwork proposal target 5 | `proposal-targets`: Upwork → Proposals = 5; `Targets saved` | `13-proposal-target.png` | pass 3.8 s | **restored** — dropped by the corrected journey |
| 14 | Assign one-time task | `assign-one-time`: second Quick task for A Member; row appears | `14-one-time-task.png` | pass 6.7 s | identical |
| 15 | Change assignee | `change-assignee`: Work row assignee select → Owner; persisted | `15-change-assignee.png` | pass 5.1 s | identical |
| 16 | Change deadline | `change-deadline`: Work row due date → +2 days; persisted | `16-change-deadline.png` | pass 2.6 s | identical |
| 17 | Change recurring target | `change-recurring-target`: LinkedIn → Connections = 25; `Targets saved` | `17-recurring-target.png` | pass 3.8 s | **restored** — dropped by the corrected journey |
| 18 | Rep sees work | `rep-sees-work`: rep login; `/tasks` shows assigned work | `18-rep-work.png` | pass 6.0 s | identical |
| 19 | Rep records completion | `rep-completes`: rep completes a task; view refreshes | `19-completion.png` | pass 4.3 s | identical |
| 20 | Owner sees progress | `owner-progress`: `/dashboard` shows credited work | `20-owner-progress.png` | pass 3.7 s | identical |
| 21 | Owner follow-up | `owner-follow-up`: People → Follow-up opens the composer | `21-follow-up.png` | blocked (pre-owner-merge) | V16 runs it post-integration |
| 22 | Backup takes over | `backup-takes-over`: Upwork profile shows `covered by A Manager`; LinkedIn backup chain includes A Member | `22-backup-coverage.png` | pass 5.4 s | **restored** — dropped by the corrected journey |
| 23 | Primary returns | `primary-returns`: coverage restore; single primary; history renders | `23-primary-returns.png` | pass 10.4 s | **restored** |
| 24 | Unassigned employee blocked | `member-blocked`: member `GET /api/admin/work-setup` → 401/403; `/admin/targets` redirects | `24-member-blocked.png` | pass 2.8 s | identical |
| 25 | Cross-tenant rejected | `cross-tenant`: org B owner reads org A lead → 403/404; no `Member Client` content | `25-cross-tenant.png` | pass 7.0 s | identical |
| 26 | Conversation regression | `conversation-regression`: lead thread renders `Hello from Relay` / `Thanks, tell me more` | `26-conversation.png` | pass 1.9 s | identical |
| 27 | Upwork + opportunity regression | `upwork-opportunity-regression`: `/opportunities` and `/upwork` render; no application submitted | `27-upwork-opportunities.png` | pass 3.2 s | corrected journey used `/jobs` and failed on the baseline; V16 asserts `/opportunities` + `/upwork` |

Combined steps: none. Every original requirement has its own numbered step in
`v16-journey.mjs`. The corrected `v15-journey.mjs` merged 7/8/9 into a loop and
dropped 11, 13, 17, 22, 23; V16 keeps all 27 separate so the map is 1:1.

## V16 behaviours (new)

| # | Behaviour | Evidence | Assertion | Screenshot |
|---|---|---|---|---|
| 28 | Channel management from `/team` | `v16-channel-management` | profile Channels tab lists LinkedIn/Upwork/Email, exposes Add channel and a target editor | `28-channel-management.png` |
| 29 | Schedule / pause persistence | `v16-schedule-persistence` | `POST /api/admin/work-setup` with `overrides:[{activityType, date, targetCount:null}]`; `GET` returns the stored override; schedule UI shows the lane as paused after reload | `29-schedule-pause.png` |
| 30 | Inactive employee handling | `v16-inactive-employee` | deactivate A Admin in People; absent from the assignment picker; assignment naming it does not take effect; reactivated | `30-inactive-employee.png` |
| 31 | Backup transfer | `v16-backup-transfer` | `POST /api/team/assignments/transfer` preview count ≥ 1; confirm moves the task; DB `assignee_rep_id` = backup and `created_by_rep_id` unchanged | `31-backup-transfer.png` |

## Existing-functionality parity (V16 additions)

| # | Surface | Evidence | Assertion | Screenshot |
|---|---|---|---|---|
| 32 | Sales | `sales-regression` | `/leads` renders the pipeline | `32-sales.png` |
| 33 | Training (manager) | `training-regression` | `/team/training` shows `Onboarding readiness` | `33-manager-training.png` |
| 34 | Training (rep) | `training-rep-regression` | `/training` renders the rep program | `34-rep-training.png` |

Upwork (step 27), opportunities (step 27), communication (steps 26 + the
provenance/suppression security checks) and sales (step 32) are covered
explicitly.

## Security checks

| Check | Method | Expected |
|---|---|---|
| unauthenticated-access | anon context → `/dashboard`; `GET /api/me/status` | redirect to `/login`; API 401 |
| cross-tenant-access | org B owner → org A lead API; `/api/admin/revenue-identities` | 403/404; org A id absent |
| role-escalation | member → `POST /api/admin/targets`; `POST /api/team/profile-onboarding` | 403/401 |
| sender-identity-provenance | rep sends via `/api/leads/[id]/conversation/send`; read `messages` | outbound row has `sender_profile_id`, `revenue_identity_id`, `rep_id` |
| communication-suppression | rep pastes an opt-out inbound, then sends | send refused (409); no outbound ledger row |

## Role matrix

| Role | Actor | Evidence |
|---|---|---|
| owner | `owner.stg@org-a.test` | steps 1–21, 28–34; security role-escalation (actor) |
| manager | `manager.stg@org-a.test` | step 22 (covers a profile); step 31 (receives the transfer) |
| rep | `member.stg@org-a.test` | steps 18–19, 24; security provenance + suppression |
| backup operator | `member.stg@org-a.test` | steps 6, 22 (LinkedIn backup; covers Upwork) |
| inactive employee | `A Admin` (`0a…0002`) | step 30 |
| unauthorized user | `anonymous@example.invalid` + member on admin APIs | step 24; security unauthenticated + role-escalation |
| cross-tenant | `bowner.stg@org-b.test` | step 25; security cross-tenant |

## Persistence after refresh

| Change | Written at | Re-read after |
|---|---|---|
| Profile / primary / backup | steps 4–6 | step 28 reloads the Channels tab; step 29 GET work-setup |
| Channel targets | steps 10, 11, 13, 17 | step 29 GET work-setup returns the stored lanes |
| Schedule pause | step 29 | fresh `GET /api/admin/work-setup` + fresh `/admin/channels/[id]` |
| Inactive flag | step 30 | fresh picker render + GET work-setup |
| Task assignee / due | steps 15–16 | fresh `/team?tab=work` |
| Transfer | step 31 | fresh `/team?tab=work` + DB read |

## No external send / no real application

- Step 3 opens the invitation dialog and cancels. No invitation is sent.
- Step 27 renders `/opportunities` and `/upwork`; no application is submitted.
- `sender-identity-provenance` logs a message through `logSentMessage`, which
  writes the ledger and never dispatches an external send.
- `communication-suppression` writes an inbound opt-out and asserts the send is
  refused before any ledger write.
- No script calls an Upwork apply, email provider, or production endpoint.

## Reproduce (after integration)

```bash
pnpm exec next build
cp -R .next/static .next/standalone/.next/static
PORT=3200 HOSTNAME=127.0.0.1 node --env-file=.env.local .next/standalone/server.js &
RELAY_STAGING_DATABASE=relay_v15_design node scripts/qa/v15-fixtures.mjs
node scripts/qa/v16-journey.mjs
```

## Integration notes

1. **V16 selectors are unverified.** No V16 code was committed when this map was
   written. Steps 28–31 target the contract surfaces (`/api/admin/work-setup`
   `overrides`, `/api/team/assignments/transfer`, `/team` channel management,
   `listActiveAssignableReps`). If the integrated UI differs, adjust the
   selectors in `scripts/qa/v16-journey.mjs` — the assertions stay.
2. **Corrected V15 journey is not green on the baseline.** A re-run of
   `v15-journey.mjs` against the V15 build gave 21/22 (step 22 `/jobs`
   "jobs surface missing") and 1/2 security (cross-tenant login flake: the
   security context does not wait for `#login-email`/hydration before clicking
   `button.auth-submit`). `v16-journey.mjs` uses the robust `Actor.login()`
   everywhere and asserts `/opportunities` + `/upwork` for step 27. See the
   release report.
3. Step 29 uses `/admin/channels/[identityId]` as the canonical schedule UI. If
   the team workstream moves the schedule editor under `/team`, update the URL;
   the persistence assertion is UI-independent.
4. **Baseline channel-value bug (integration note).** The profile-detail
   "Add channel" dialog posts to `/api/admin/revenue-identities`, which only
   accepts `linkedin | email | upwork | other` and maps `direct_apply` /
   `easy_apply` to `other`. The journey therefore adds apply channels through
   `/api/team/profiles/[id]/channels` (which stores the real channel). If V16
   routes channel management through the admin endpoint, that endpoint must
   accept the apply channels or the target packs (Applications) will be wrong.
   File: `src/app/api/admin/revenue-identities/route.ts` (unowned in the
   matrix) and `src/components/team/team-profile-detail.tsx` (team).
5. **Baseline profile picker scoping.** The Profiles tab has several
   "Unassigned" primary selects (fixture profile `A Solo LinkedIn` has no
   canonical coverage), and a generic `div.rounded-xl` selector also matches
   the whole profiles panel. The journey uses a **unique profile name per run**
   and scopes steps 5/6 to `div.rounded-xl.border` + that name, then asserts the
   select value persists. Any V16 picker change must keep the created profile
   distinguishable. Task titles are also run-unique so a dirty staging database
   cannot make the Work-row selectors ambiguous.
