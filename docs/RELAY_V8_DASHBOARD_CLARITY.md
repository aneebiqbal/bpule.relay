# Relay V8 — Dashboard clarity pass

**Branch:** `feat/dashboard-clarity`
**Base:** `main` @ `dd49e500` (V7 dashboard reconstruction + V7.1 certification)
**Goal:** make the Rep and Admin homes answer "what's on fire / what do I do next" faster and more honestly, without touching the accounting contract.

---

## 1. What I audited

Read the V7 reconstruction doc, the live Rep home and Admin dashboard (populated DB), and the
rendered pages in the browser. The V7 IA (period control → exec summary → team execution →
daily matrix → intervention center → recent activity; Rep: My Day → next actions → profiles →
tasks → commitments → history) is sound. The weaknesses were in the reading, not the IA.

## 2. Rep home

| Issue | Fix |
|---|---|
| "Progress over time" rendered weekly/monthly target bars **and** "Not enough activity yet to draw a trend" — a contradiction. | Empty state now separates "no daily target set" from "target set, no activity yet". |
| The 14-day trend was a single flat bar with no breakdown. | Stacked daily bars (replies / meetings / tasks) with a legend and a per-day tooltip; total credited across the window is stated. |
| Weekly/monthly numbers were presented as if real goals. | Labelled "· derived" (daily target × elapsed working days), matching `loadRepTargetWindows`. |
| "Credited work today" empty state was a dead end. | Added an "Open inbox" CTA. |
| Over-target days looked identical to 100%. | Header flags "· over target" when completed > assigned. |

## 3. Admin home

| Issue | Fix |
|---|---|
| The 5 stat tiles told you the numbers but not the funnel. | Added an **org-day truth** band: `Tracked → Requirement → Assigned → Unallocated → Credited` with a credited-vs-assigned bar, the invariant note, and an "over target" label. |
| "Recent activity" empty state was a dead end. | Empty state now explains what will appear and links to the activity report. |

## 4. Deliberately unchanged

- The accounting contract and every metric source (`lanePersonalTarget`, `getOrganizationDailySummary`,
  ACCT-D10 net task completions, Upwork apply idempotency, org business date).
- Period presets, the drillable matrix, the team table, the Recharts trend, the design tokens.

## 5. Verified

- `tsc --noEmit` clean; ESLint clean on the changed files.
- Browser-checked on the live VPS build: Rep home shows the legend + honest empty state; Admin home
  shows the funnel band and the credited/assigned bar.

## 6. Next candidates (not done)

1. Admin: team-execution totals footer; "vs previous period" deltas.
2. Rep: a real 12-week heatmap instead of the 14-day bar strip.
3. Admin: recent-activity source parity (the V7 doc flags it can stay empty depending on the feed).
