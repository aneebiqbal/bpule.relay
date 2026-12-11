# Relay V15 — browser acceptance evidence

Owner: Design agent (`feat/v15-design`).
Script: `scripts/qa/v15-acceptance.mjs`.
Latest run: `qa-artifacts/v15/run-2026-12-11T01-06-29-808Z/`
(`journey.json`, `journey.md`, 25 desktop + 5 mobile screenshots).

## Environment

| Item | Value |
|---|---|
| App | Next.js 16.3.4, production build served by `.next/standalone/server.js` on `127.0.0.1:3200` |
| Database | disposable local PostgreSQL 18, database `relay_v15_design` (never production) |
| Fixtures | `RELAY_STAGING_DATABASE=relay_v15_design node scripts/qa/v15-fixtures.mjs` |
| Auth | real Better Auth sessions; `owner.stg@org-a.test`, `manager.stg@org-a.test`, `member.stg@org-a.test`, `bowner.stg@org-b.test` (password `staging-password-1`) |
| Browser | Playwright Chromium, headless; desktop 1440×1000, mobile 375×844 |

Reproduce:

```bash
pnpm exec next build
cp -R .next/static .next/standalone/.next/static
PORT=3200 HOSTNAME=127.0.0.1 node --env-file=.env.local .next/standalone/server.js &
RELAY_STAGING_DATABASE=relay_v15_design node scripts/qa/v15-fixtures.mjs
node scripts/qa/v15-acceptance.mjs
```

No external message was sent and no real application was submitted. Step 3
opens the invitation dialog and does **not** submit it (an invitation is an
external email). Step 21 uses no writes.

## Journey results — baseline product, 2026-12-11

26 of 27 steps pass; 1 step is blocked on another agent’s unmerged surface.
Total **67 clicks**, **121.7 s**.

| # | Step | Status | Clicks | Elapsed |
|---|------|--------|--------|---------|
| 1 | Owner login | pass | 0 | 3.8s |
| 2 | Team workspace | pass | 0 | 1.8s |
| 3 | Add BD rep (invite dialog, role gating) | pass | 1 | 2.7s |
| 4 | Create profile (paste source, 4 channels) | pass | 13 | 9.4s |
| 5 | Assign primary | pass | 5 | 5.4s |
| 6 | Assign backup | pass | 5 | 5.0s |
| 7 | Add LinkedIn channel | pass | 1 | 2.4s |
| 8 | Add Upwork channel | pass | 1 | 2.4s |
| 9 | Add Email channel | pass | 5 | 5.2s |
| 10 | Easy Apply target → 20 | pass | 3 | 3.9s |
| 11 | Direct Apply target → 10 | pass | 3 | 4.0s |
| 12 | Custom daily task | pass | 5 | 7.3s |
| 13 | Upwork proposal target → 5 | pass | 3 | 3.8s |
| 14 | One-time task assigned to rep | pass | 5 | 6.7s |
| 15 | Change assignee | pass | 3 | 5.1s |
| 16 | Change deadline | pass | 2 | 2.6s |
| 17 | Change recurring target | pass | 3 | 3.8s |
| 18 | Rep login sees work | pass | 0 | 6.0s |
| 19 | Rep records completion | pass | 1 | 4.3s |
| 20 | Owner sees progress | pass | 0 | 3.7s |
| 21 | Owner adds follow-up | **blocked** | 0 | 1.6s |
| 22 | Backup takes over | pass | 3 | 5.4s |
| 23 | Primary returns, one owner, history kept | pass | 5 | 10.4s |
| 24 | Unassigned employee blocked | pass | 0 | 2.8s |
| 25 | Cross-tenant rejected | pass | 0 | 7.0s |
| 26 | Conversation regression | pass | 0 | 1.9s |
| 27 | Upwork + opportunity regression | pass | 0 | 3.2s |

Step 21 note: *“Team → People inline ‘Add follow-up’ is Agent 7’s new surface;
not present at baseline.”* It will pass as soon as `feat/v15-owner` is
integrated; the assertion and screenshot hook are already in the script.

## Before / after click counts

The V15 information-architecture and Team-workspace consolidation (Agents 1 and
2) had not landed when this run was measured, so the honest comparison is:
baseline measured now versus the same script re-run after integration.

| Surface | Before (this run) | After (target) | Why |
|---|---|---|---|
| Team domain entry → roster | 0 clicks, 1.8s | same or lower | three-tab workspace removes the extra “Reps/People” hop |
| Create profile | 13 clicks, 9.4s (6-step wizard) | ≤ 8 clicks | compact form + inline channels (Agent 3) |
| Add person | 1 click + dialog (Admin → People) | 1 inline row action | People tab primary action (Agent 2) |
| Targets | 3 clicks each across profile tabs | 1 inline edit per row | Profiles tab inline daily target (Agent 2) |
| Task assignee/due/target | 3 + 2 + 3 clicks | 1 inline edit each | Work tab inline editing (Agent 2) |
| Badges / empty states | two systems, decorative offset shadow | one `V4Chip`/`V4Empty` language | applied in this branch |
| Motion | `transition-all` on buttons/inputs | property-scoped transform/opacity + house easing | applied in this branch |

Re-run the identical script after integration to populate the after column;
the script fails loudly on any selector that the new surfaces change, so it
doubles as a parity check.

## Security verification (4/4)

| Check | Method | Result |
|---|---|---|
| Unauthenticated access | anon context → `/dashboard` | redirected to `/login`; `/api/me/status` → **401** |
| Cross-tenant access | org B owner → org A lead API + page | API **403/404**; org A id absent from org B identity payload; page shows no “Member Client” |
| Role escalation | member → `POST /api/admin/targets`; member → `POST /api/team/profile-onboarding` | both **403**; `/admin/targets` redirects to dashboard |
| Sender-identity provenance | member sends a connection note through `/api/leads/[id]/conversation/send`, then read the ledger | outbound row: `rep_id=0a…0004`, `sender_profile_id=0d…0001`, `revenue_identity_id=0e…0001` — server-resolved, never client-supplied |

## Mobile parity (375×844)

Owner and rep sessions walked `/dashboard`, `/team`, `/tasks` at 375px. No
route exceeded the viewport (`scrollWidth − innerWidth ≤ 2px`). Screenshots:
`mobile-owner-_dashboard.png`, `mobile-owner-_team.png`,
`mobile-owner-_tasks.png`, `mobile-rep-_dashboard.png`, `mobile-rep-_tasks.png`.

## Artifacts

- `qa-artifacts/v15/run-2026-12-11T01-06-29-808Z/journey.json` — machine-readable
  steps, notes, click counts, timings, totals.
- `qa-artifacts/v15/run-2026-12-11T01-06-29-808Z/journey.md` — the tables above.
- 27 step screenshots (desktop) + 5 mobile screenshots in the same directory.
- `qa-artifacts/v15/probes-{owner,manager,member}.txt` — raw authenticated
  surface probes used by the audit.

## Integration notes (blocking / follow-up)

1. Step 21 needs Agent 7’s Team → People “Add follow-up” control.
2. Navigation consolidation (Agent 1) should remove the duplicate destinations
   listed in `docs/v15/design-audit.md`; the script asserts the target tab
   labels and will pass unchanged once they exist.
3. The wizard currently creates four channels but only offers LinkedIn /
   Direct Apply / Easy Apply / Upwork; the Email lane is added from the profile
   detail. A compact create form should offer all five.
4. Fixture-only limitation: `staging-fixtures.mjs` deletes users with
   `id::text like '0%'`, which also matches unrelated UUIDs (e.g.
   `02b2d1bc-…`). `scripts/qa/v15-fixtures.mjs` scopes deletes to its own orgs
   instead; the orchestrator should port that guard before shared runs.
