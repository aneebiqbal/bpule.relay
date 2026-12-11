# Relay V15 — authenticated UX design audit

Owner: Design agent (`feat/v15-design`).
Scope: every authenticated surface reachable by owner, admin, manager and rep,
at baseline `5efeaeff`, running Next.js 16.3.4 against an isolated local
staging database (`relay_v15_design`). This audit covers the surfaces and the
redesign applied inside the files this agent owns (`src/components/ui/**`,
`src/components/v4/primitives.tsx`). Surfaces owned by other agents are
recorded as integration notes, not edited.

## Method

- Real Better Auth sessions for `owner.stg@org-a.test`, `manager.stg@org-a.test`
  and `member.stg@org-a.test` (password `staging-password-1`), plus
  `bowner.stg@org-b.test` for cross-tenant checks.
- Playwright Chromium at 1440×1000 (desktop) and 375×844 (mobile), driving real
  clicks. Raw probe output: `qa-artifacts/v15/probes/*.txt`.
- DOM and console inspection per route (`/dashboard`, `/team`, `/team/profiles`,
  `/team/profiles/[id]`, `/tasks`, `/leads`, `/chats`, `/opportunities`,
  `/performance`, `/admin/channels`, `/admin/targets`).
- Source trace for every finding so the fix lands in the owning file.

Environment and fixture reproduction:

```bash
psql -h 127.0.0.1 -p 5433 -U mac -d postgres -c "create database relay_v15_design"
RELAY_STAGING_DATABASE=relay_v15_design node scripts/qa/staging-bootstrap.mjs
RELAY_STAGING_DATABASE=relay_v15_design node scripts/qa/v15-fixtures.mjs
cp .env.staging .env.local   # then set SCOUT_DB=supabase, port 3200, trusted origins
pnpm exec next dev -p 3200 --webpack
node scripts/qa/v15-acceptance.mjs
```

`shortcut:` fixtures reuse the shared staging schema but a private database;
upgrade to per-run databases when parallel QA agents collide.

## Confusing surfaces

Severity: **S** stops a task, **M** adds avoidable steps/ambiguity, **L** polish.

### 1. Three competing badge languages — M

`Badge` (rounded-md, h-5, 10px, border-transparent), `StatusBadge`
(rounded-full, 11px, dot) and `V4Chip` (rounded-full, 10px, ring) render status
three different ways. Consumers pick arbitrarily: `team-profile-detail.tsx`
uses both `ChannelBadge` and `V4Chip`; tables mix `Badge` and raw pills.

**Redesign applied:** `StatusBadge` is now a thin wrapper over `V4Chip` (one
radius, one ring, one tone scale; `orange→warning`, `cobalt→info`). No consumer
changes were required.
**Integration note D1:** `Badge` is still a second system. Agents should migrate
its four consumers to `V4Chip`/`StatusBadge` and delete `badge.tsx`.

### 2. Two empty-state systems, one with a decorative offset shadow — M

`EmptyState` used the legacy `.srf-dossier` class (hard 6px offset shadow,
orange circular icon) while `V4Empty` used a success check. Neither matched the
V4 ambient-shadow language, and a success check on an empty list reads as a
contradiction.

**Redesign applied:** `EmptyState` uses `bg-bone-raised/50` + `ring-1 ring-line`
and a neutral stone icon in a hairline ring. `V4Empty` now uses a neutral
`Inbox` icon instead of a success check.
**Integration note D2:** page owners may delete their local empty markup and use
`V4Empty`; do not keep both on one surface.

### 3. Nested tabs compete with the shell rail and with each other — S

Profile detail renders six tabs (Overview, Channels, Schedule, Knowledge,
Execution, History). Channels tab itself contains a People editor, a targets
editor, a coverage action bar and a “Continue” shortcut. The shell simultaneously
shows the Team secondary rail. Task surfaces add a second view switcher
(My Tasks / Today / Overdue / Upcoming / Completed). This is the “nested tabs +
decorative panel” overload the brief calls out.

**Redesign applied:** none possible here — profile detail is Agent 3’s file.
**Integration note D3:** collapse profile detail to three tabs (Overview,
Channels, Activity). Move Schedule/Knowledge/Execution into Channels or a side
sheet; move History to a filter on Activity.

### 4. Duplicate and near-duplicate navigation — S

Observed in `relay-shell-nav.ts`:

- Sales: Prospects, Leads, Pipeline are three entries for one lead list.
- Work: five views of one task table (My Tasks, Today, Overdue, Upcoming,
  Completed) plus Training and Opportunities.
- Team: Reps and People both lead to the roster; Profiles is separate.
- Admin: “Team Command” and “Activity History” both point at `/dashboard`;
  Control Center, People & Roles, Work Setup, Channels, Handoffs overlap.
- “Performance” exists twice with different targets (`/team/performance` and
  `/performance`).
- Home / Studio / Content aliases (`/content`, `/studio`, `/content-v2`) create
  three apparent destinations.

**Redesign applied:** none — navigation is Agent 1’s file.
**Integration note D4:** adopt the contract domains (Today, Team, Sales,
Projects, Studio) and delete duplicate destinations; keep old URLs as redirects.
Mobile bottom bar must become Today / Team / Sales / More (currently Home /
Sales / Jobs / Inbox / More).

### 5. Team command center has five competing surfaces and three primaries — S

`/team` shows: a 7-stat strip where every stat is a link, an action queue, a
coverage exception list, a roster table, then three collapsible panels
(Responsibilities, Target progress, Recent changes). The header offers three
primary-looking buttons (Assign people, Work Setup, Setup assistant). A manager
cannot tell which one action starts their day.

**Redesign applied:** none — Agent 2 owns the container.
**Integration note D5:** the contract’s three-tab workspace (People / Profiles /
Work) with one inline primary action per row is the fix. Keep the overview
strip, drop the three `<details>` panels into the Work/Profiles tabs.

### 6. Terminology drift across roles — M

Same entity, four names: rep / person / operator / member. Same object, four
names: profile / account / sending identity / channel. Targets are called Work
Setup, Targets, Daily targets, Plan lanes, expectations. Roles appear as
Primary / Operator / Backup and as Owner / Admin / Manager / Member.

**Redesign applied:** audit only.
**Integration note D6:** publish a one-line glossary and use contract terms in
new UI: People, Profile, Channel, Primary/Backup, Target, Follow-up, Task.

### 7. Role authority is invisible until it fails — S

- A user with organisation role MANAGER is not a manager unless they also own a
  team membership (`isManager = OWNER || ADMIN || managedTeamIds.length > 0`).
  Baseline fixtures had no membership, so `manager.stg` lost the entire Team
  domain and `/team` redirected to `/performance`.
- `capabilities` rows are seeded per-organisation; a freshly created org has
  none, so members can be blocked from their own work.
- `reps.role` (legacy admin/rep) and `organization_roles.role` disagree.

**Redesign applied:** `scripts/qa/v15-fixtures.mjs` now seeds teams,
memberships and capabilities for both fixture orgs so journeys reflect a real
workspace.
**Integration note D7:** show authority in the UI (“You can see Team because you
manage BD”), and make sure org provisioning seeds capabilities at creation.

### 8. Dead routes and console noise — M

`/rep` returns the not-found page for every role (rep surfaces live under
`/dashboard`). Unauthenticated API polling logs repeated 401s. Leads tables log
React key warnings. A rep can hit dead ends without explanation.

**Integration note D8:** redirect `/rep` to the role home; silence expected 401
polling; fix the `LeadsTable` key warning.

### 9. Inbox and workspace scoping surprise — S

With fixture threads present, `/chats` shows “No conversations in this view” and
`0 need reply`; `/leads` scopes to a single identity (“Every active opportunity
for A Upwork — 0 total”) and does not explain how to switch. A rep cannot tell
whether they have no work or are looking at the wrong workspace.

**Integration note D9:** surface the active workspace with a visible switcher,
show “No work in this workspace — switch workspace” instead of a bare empty
list, and make inbox counts agree with thread state.

### 10. Motion and elevation violate the design system — M

- `transition-all` in `Button`, `Badge`, `Input`, `Select`, `Textarea` animates
  layout properties.
- Toasts used `shadow-lg` + 1px borders; drawers used `shadow-2xl`.
- No scroll-entry primitive existed, so pages either snapped or were static.

**Redesign applied:** interactive transitions are now explicit
(transform/background/border/color/box-shadow) with the house cubic-bezier
`cubic-bezier(0.22,1,0.36,1)`; toast/drawer use diffused ambient shadows and
`ring-1`; added `V4Reveal` (IntersectionObserver, transform + opacity + blur
only, reduced-motion safe) and `V4ArrowCta` (button-in-button arrow CTA).

### 11. Primary-action styling is inconsistent — M

Buttons appear as `bg-solid` pills hand-rolled in page components, the
`Button` component, orange `Add person`, and link-styled CTAs. There is no
shared “one obvious primary action”.

**Redesign applied:** added `V4ArrowCta`. Page owners should adopt it for the
single primary action per context.
**Integration note D10:** delete hand-rolled `bg-solid` header buttons; use
`V4ArrowCta` or `Button`.

### 12. Accessibility and empty-state semantics — L

Empty states announced a success icon; statuses relied on tint alone in some
tables; drawer focus management was good (focus trap, Escape, restore).

**Redesign applied:** neutral empty icons, text+tone badges, ring-based
controls. Verified keyboard/focus behaviour stays intact (no changes to
`V4Drawer`).

## Redesigns applied (this branch)

| File | Change |
|---|---|
| `src/components/ui/status-badge.tsx` | Delegates to `V4Chip`; one badge language; tone map kept |
| `src/components/ui/empty-state.tsx` | Removed decorative `srf-dossier` offset shadow; ring + neutral icon |
| `src/components/v4/primitives.tsx` | `V4Empty` neutral icon; `V4Error` ring instead of border; drawer ambient shadow; added `V4ArrowCta`, `V4Reveal` |
| `src/components/ui/button.tsx` | GPU-safe transition list + house easing |
| `src/components/ui/badge.tsx` | `transition-colors` + house easing |
| `src/components/ui/input.tsx`, `select.tsx`, `textarea.tsx` | Property-scoped transitions + house easing |
| `src/components/ui/toast.tsx` | Ring + diffused shadow instead of border + `shadow-lg` |
| `scripts/qa/v15-fixtures.mjs` | Isolated DB fixtures incl. teams, memberships, capabilities |

No app surface outside these files was modified. The grep evidence for the
original violations (transition-all, shadow-lg, srf-dossier, three badge
systems) is quoted in the audit trail under `qa-artifacts/v15/`.

## Integration notes for the orchestrator

- **D1** Migrate `Badge` consumers to `V4Chip`; delete `badge.tsx`.
- **D2** Use one empty state (`V4Empty`) per surface.
- **D3** Collapse profile detail tabs to three; move extras to sheets/filters.
- **D4** Ship the V15 navigation (Agent 1) and retire duplicate destinations;
  mobile bar = Today / Team / Sales / More.
- **D5** Ship the three-tab Team workspace (Agent 2); remove the three
  `<details>` panels and extra header primaries.
- **D6** Apply the glossary in all new copy.
- **D7** Surface authority; seed capabilities at org creation.
- **D8** Redirect `/rep`; fix `LeadsTable` keys; quiet expected 401 polling.
- **D9** Visible workspace switcher + explanatory empty states.
- **D10** Replace hand-rolled header buttons with `V4ArrowCta`/`Button`.

## Verification

- `pnpm exec tsc -p tsconfig.v15check.json` — clean.
- `pnpm exec eslint` on all changed UI/primitives files — clean.
- Browser acceptance (`node scripts/qa/v15-acceptance.mjs`): **26/27 steps
  pass, 67 clicks, 121.7 s**; step 21 is blocked on Agent 7’s follow-up
  surface. Security **4/4** (unauthenticated 401, cross-tenant denied, role
  escalation 403, sender provenance recorded). Mobile 375px parity pass with no
  horizontal overflow.
- Evidence: `docs/v15/browser-acceptance.md`, `qa-artifacts/v15/run-*/`.
