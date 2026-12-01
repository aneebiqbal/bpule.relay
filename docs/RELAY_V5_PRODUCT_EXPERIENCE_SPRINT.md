# RELAY V5.0 — Product Experience & UI/UX Consolidation

**Branch:** `feat/v5.0-product-experience` (from `feat/v4.9-product-ux`, which is
`origin/main` + the open PR #79)
**Date:** 2026-12-01
**Scope:** audit-driven consolidation, accessibility, and completing the Rep
Dashboard's calculated-but-unrendered payloads. No migrations, no production
writes, no merge/deploy.

---

## 0. Baseline

- `origin/main` = `fa3242c9`; PR #79 (V4.9) open and mergeable.
- Concurrent work exists in the `relay-command-center` worktree
  (`ci/auto-deploy`, ahead 1) — left untouched.
- V5.0 branches from `feat/v4.9-product-ux` so the certified V4.9 work is
  preserved and verifiable.

Three parallel read-only audits were run: route/navigation inventory, design
system duplication, and accessibility.

---

## 1. Rep Dashboard — the named gap, closed

The V4.9 audit found that `/dashboard` **computed** a large payload
(`trendPoints`, `activityDaily`, `targetWindows`, `outcomeEvents`,
`tasksCompletedToday`, `resumeWork`, …) that nothing rendered; the only consumer
was a dead `rep-home-view.tsx`.

- New `src/components/rep/rep-home-trend.tsx` renders two panels from the
  **existing canonical payloads** (no second calculation):
  - **This week** — weekly/monthly progress derived from the stored daily
    target × elapsed working days, plus a 14-day activity bar strip.
  - **Activity today** — replies sent, connections, meetings, wins, proposals and
    tasks completed, each traceable to the canonical counting rule.
- Deleted the dead `src/components/rep/rep-home-view.tsx` and `src/components/v3/visuals.tsx`
  (its only importer), and migrated the two source-reading tests to the V4 home.
- Test: `tests/rep-home-trend.test.ts`.

Verified in a real browser for a manager and a member (8/8 checks).

---

## 2. Accessibility

An axe-core harness (`/tmp/relay-a11y.mjs`) signs in and scans 19 routes.
Baseline: **6 serious violations**.

Fixes:
- `label-content-name-mismatch` on the Admin home — the `Fact` link's
  `aria-label` omitted the visible hint; the accessible name is now the visible
  text.
- `color-contrast` on `/performance` and the marketing chrome: the remaining
  `text-orange` / `text-orange-light` text usages were remapped to the
  accessible `--orange-ink` token; the marketing status text and footer copy
  dropped the opacity that was defeating `--console-mute`; the public canvas
  `--color-stone` now matches the AA `--stone` token; the featured pricing label
  got a `.text-label--console` variant because the unlayered `.text-label`
  utility overrode the arbitrary colour.
- Two native `<dialog open>` overlays (CV compare, manual job import) now call
  `showModal()`, giving Escape, focus trap and scroll lock, with
  `aria-labelledby` names.
- The command palette and the mobile nav / More sheets now use the shared
  `useModalA11y` hook (Escape, Tab trap, scroll lock, focus return).

Result: **0 axe violations across 19 routes** (wcag2a/2aa/21a/21aa).

Remaining known a11y debt (not fixed): five `role="tablist"` implementations do
not implement the ARIA arrow-key pattern; ~30 placeholder-only form controls.

---

## 3. Security / correctness

- **`/admin/qa` had no server role gate** — the client workspace is now
  `components/admin/qa-center.tsx` behind a server page that calls
  `requireProductAdmin()`. Verified: admin reaches it, a member is redirected.
- **`/tasks?scope=team` was a no-op** — managers already see team-assigned work
  at `/tasks`; the unread param was removed from the nav, the palette and the
  `/team/tasks` redirect.
- **Legacy profile links repointed** — `/manage-profiles` and `/profiles` now
  link `/team/profiles` directly (5 call sites).
- **Deleted the redundant `/admin/revenue-identities` page** — `next.config.ts`
  already performs the same permanent redirect.

---

## 4. Design system / dead code

The duplication audit identified the canonical implementation per concept
(`ui/button`, `ui/dialog`, `ui/drawer`, `ui/data-table`, `ui/tabs`, `v4/V4Panel`,
`v4/V4Empty`, `v4/V4Avatar`, `v4/V4StatStrip`, `ui/page-header`, `ui/alert`).

Phase 0 (provably unused, zero behaviour change) shipped:
- Deleted `ui/card.tsx`, `ui/progress.tsx`, `v3/visuals.tsx` (all 0 importers).

Phased caller migration (avatar, skeleton, priority mark, empty state, drawer,
alert, header, chip) is documented by the audit but **not** executed here — each
step needs its own verification pass, and the brief forbids a mass rewrite.

---

## 5. Route inventory (summary)

130 page routes inventoried with KEEP / IMPROVE / CONSOLIDATE / REMOVE decisions.
No broken nav href; all 13 `next.config` redirects and 21 page redirect stubs
resolve. Consolidation applied: the redundant admin page, the dead `?scope=team`
param, and the live legacy profile links. The remaining redirect stubs are
deliberately kept (they preserve deep links at zero cost).

---

## 6. Verification

| Gate | Result |
|---|---|
| `tsc --noEmit` | 0 errors |
| `eslint .` | 0 errors |
| `vitest run` | see §7 |
| `npm run build` | exit 0 |
| `scripts/qa/staging-e2e.mjs` | 19/19 |
| axe-core, 19 routes | **0 violations** |
| Rep Home trend browser check | 8/8 |
| V5.0 consolidation browser check | 5/5 |

---

## 7. Remaining risks / not done

- The unit suite still has 2 live-provider failures
  (`company-extraction`, `intelligence-v3/live-abulhakim`) that skip in CI.
- ARIA arrow-key support for tabs, and placeholder-only form labels, are open.
- The phased component migration and the dead CSS token/keyframe purge are not
  done (proven dead, but each deletion needs its own verification).
- No screenshots (harness cannot hold a desktop window); DOM/HTTP evidence used.
- No production migration, deploy, or data change; PR #79 is still open and
  unmerged, so V5.0 stacks on it.
