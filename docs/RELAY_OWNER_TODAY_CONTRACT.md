# Relay — Owner Today product contract

Mode: DESIGN INTELLIGENCE 3.1.0 **Studio**. Baseline `9b9256be`.
This is the shared contract for the owner-facing transformation. Code wins over
this document; where they disagree, open a fix.

## 1. Brief

**User.** The founder/owner of Breakthrough Pulse, opening Relay once a day,
on desktop, with authority over every employee, profile and commercial outcome.
Also the manager variant of the same surface.

**Job.** In the first viewport answer: how is the company performing, who is
working, what are they working on, what needs my attention, are we making
commercial progress, are people producing quality work, is Relay operating.

**First.** Attention (who/what needs the owner) and the executive numbers with
their scope. **Frequent.** Drill into a person, a profile, a lead; reassign or
follow up. **Secondary.** Trends, AI operations, system health. **Disclose.**
Advanced allocation, seats, reconciliation, permissions.

**Preserve.** Canonical loaders, task writer, coverage engine, inbox counts,
outcome events, feedback/learning authority, RLS, historical attribution.

**Constraints.** Relay restraint personality: bone/ink, IBM Plex, 2–12px
radii, hairline rings, orange is the only signal. No new metric authority, no
second component system, no surveillance, no invented metrics.

**Failure.** Empty team, missing trend, missing coverage, unknown state, no
tracked revenue — each says so honestly.

## 2. Metric contract (one authority per number)

| Display | Authority | Scope | Drill-down |
|---|---|---|---|
| Scheduled today | `teamDay.reps` (managed team) | selected business date | `/team` |
| Working now | `teamDay.counts.ACTIVE + READY_TO_CLOSE` | selected date, now | `/team` |
| Need attention | `buildTeamAttention` repIds | selected date | `/team` |
| Completed today | `Σ row.completedToday` | selected date | `/tasks?scope=team` |
| Remaining | `Σ max(0, target − completed)` (personal allocations) | selected date | `/tasks?scope=team` |
| Overdue | `countOverdueAssignedByRep` | selected date, as-of close for past days | `/tasks?view=overdue&scope=team` |
| Client replies | `getInboxCountsForRep` needsReply | selected date | `/chats?view=waiting_me` |
| Opportunities | `loadTeamLive` qualified open leads | selected date | `/opportunities` |
| Meetings / Wins | `loadOutcomeEventCounts` | selected date | `/reports/sales` |
| Proposals / Agreed / Collected revenue | **not tracked** — show `—` and say so | — | `/reports/revenue` |

**Rule.** Never show two different populations under the same label. If a
number is a personal allocation, say "personal". If it is the organization
requirement, say "organization requirement". Never `remaining ≠ allocated −
completed`.

## 3. Work-state vocabulary (live team operations)

Derived only from canonical records; never inferred from an open tab.

| State | Meaning | Source |
|---|---|---|
| Working | checked in, day ACTIVE/AT_RISK/CRITICAL | `rep_day` + `deriveRepDayState` |
| Ready to close | work complete, not closed | `rep_day` |
| Not started | no check-in yet | `rep_day` |
| On leave / unavailable | explicit availability for the date | `rep_availability` |
| Outside hours | before/after workday, not checked in | `org-clock` policy |
| No recent activity | last recorded event older than threshold | `action_events` |
| Unknown | no record | — |

Freshness timestamp is shown for every person. "No recent activity" is not
"idle"; it is "no recorded activity".

## 4. Remaining owner-action checklist (not in this checkpoint)

1. **Quality Review workspace** — message browser with filters, evidence-backed
   assessment, flag review, coaching, approved-learning revocation. Authority
   already exists (`message_feedback`, `communication_preferences`,
   `flagWeakMessage`, `reviewFeedback`, `listManagerFeedback`).
2. **Admin overview** — `/admin/command` still renders the Team workspace; build
   the organization/AI/commercial/system overview and demote Issues & Data.
3. **Rep execution queue** — one prioritized queue, profile context, explicit
   start/pause/complete against the task authority.
4. **Team roster density** — `/team` People still renders twelve columns and
   repeated responsibility cards; the owner's live-operations roster now sets
   the target composition.
5. **Profile operating center** — consolidate identity, channels, operators,
   targets, schedule, conversations and performance into one workspace.
6. **Commercial recovery forward path** — conversation-state visibility, source
   attribution, extraction telemetry (requires production data; not executed
   locally).
7. **Metric drill-down parity** — every aggregate on Today should link to the
   exact record set behind it.

## 5. Production metric certification (2026-12-14, read-only)

Live `https://relay.bpulse.dev` at SHA `9b9256be`, org `bpulse`, business date
2026-12-14, viewed as an admin on the BD team.

| Surface | Metric | Value | Population |
|---|---|---|---|
| Team | Profiles covered | 7 / 8 | full coverage plan |
| Today (old) | Profiles covered | 7 / 7 | team-filtered rows — **defect, fixed** |
| Today (old) | Target today | 5 / 504 | `loadTeamLive` personal targets |
| Team | Target today | 5 / 579 | organization requirement (ledger) |
| Team | Team personal | 5 / 504 allocated | per-rep personal allocations |
| Work Setup | Ahmad allocated | 179 | canonical ledger `assigned` |
| Team | Ahmad today | 5 / 92 | `loadTeamLive` — **defect, fixed** |
| Work Setup | Planned requirement | 579 | targetable lanes |
| Work Setup | Remaining | 586 (all lanes) / 574 (allocated) | labelled separately |

Root causes fixed in this phase:
1. Today's coverage denominator dropped profiles with no seated operator
   (`coverageRowsForTeam` filter) → now the full plan (7/8).
2. `loadTeamLive` rebuilt seats/targets with its own derivation (no
   `schedule_overrides`, different seat source, no inactive filter) → now the
   per-person target/completion figures come from the canonical
   `getOrganizationDailySummary` ledger, so Team, Today, Rep and Work Setup
   agree (Ahmad 179, not 92).
3. Team "Commitments due" (13) = follow-ups due (12) + blocked (1). The label
   carries the breakdown; the footer keeps the follow-up-only figure.

### Local verification evidence

- Before: `artifacts/audit-2026-12-14/` (92 viewport captures, production dump
  restored to a disposable local database).
- After: `artifacts/audit-2026-12-14-after/`.
- `scripts/qa/audit-capture.mjs`, `audit-fullpage.mjs`, `audit-dark.mjs`,
  `audit-a11y.mjs` reproduce the captures.
