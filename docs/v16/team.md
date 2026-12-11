# V16 — Team: routine channel management inside `/team`

Agent: WS1 `team` · branch `feat/v16-team` · baseline `ce17df79`.

## What changed

| File | Change |
|---|---|
| `src/app/(app)/team/page.tsx` | Reads `?rep=` / `?profile=` and forwards them as initial expansion state. |
| `src/components/team/team-command-center.tsx` | Expandable person rows (People), expandable profile rows with the canonical `ChannelTargetEditor` per channel (Profiles), a **Channel task** action that opens the existing `TaskComposer` with profile + channel preselected, per-channel progress, and removal of the old `/api/admin/targets/[planId]` PATCH lane editor. |
| `src/components/team/team-workload-table.tsx` | Optional generic row expansion (`expandedRepId` / `onToggleExpand` / `renderExpanded`). |
| `src/components/team/channel-target-editor.tsx` | The self-load path now attaches the payload's top-level `presets` and `catalog` to the found row, so a freshly added channel can take its first target here instead of sending the owner to `/admin/channels`. |
| `src/lib/team/load-command-center.ts` | `TeamProfileChannel` now carries canonical per-channel `target` / `completed` from `loadDailyPlanProgress`. |

No new route, no new table, no new task store, no new target authority. `/admin/channels`
still exists for advanced administration but is no longer on any routine path.

## Deep links

| URL | Behaviour |
|---|---|
| `/team?tab=people&rep=<repId>` | People tab, that person's row expanded to their assigned profiles. |
| `/team?tab=profiles&profile=<profileId>` | Profiles tab, that profile expanded to its channels with the target editor. |

## Measured clicks

Method: discrete pointer activations along the real rendered control path (the same
convention as `docs/v15/tasks.md`: a native select open+choose = 1 click, a typed
input = 1 click + typing, an automatic blur-save is not counted again). Counts start
from `/team` on the relevant tab with no deep link. "Expanded" = the profile is
already open (e.g. arrived by deep link).

| # | Capability | Before (V15) | After (V16) | After path |
|---|---|---|---|---|
| 1 | Expand a person → assigned profiles | 0 (matrix) / 1 + navigation to `/team/[repId]` | **1** | People roster → chevron |
| 2 | Expand a profile → its channels | 0 (badges) / 1 + navigation to `/team/profiles/[id]` | **1** | Profiles card → **Channels** |
| 3 | Add a channel | 2 | **2** | **Add channel** → fill name → **Add channel** |
| 4 | Add a channel-specific task | 4 (Work quick-create: profile + channel + assignee + save) | **3** (**2** expanded) | **Channels** → **Channel task** (profile, channel and assignee preselected) → **Assign** |
| 5 | Edit daily targets | 1 (inline lane input, second authority) | **2** (**1** deep-linked/expanded) | **Channels** → click number, type (blur saves) |
| 6 | Change schedules | 5 (leave `/team` → Admin → Channels → channel → day → pause) | **3** (**2** expanded) | **Channels** → day → **pause** (or type an exception) |
| 7 | Assign / replace operators | 2 (profile primary select + blur) | **2** | Profiles card → primary select (or channel editor → authorized operator) |
| 8 | Add backup coverage | 3 (Backups drawer → check → Apply) | **3** | Profile card → **Backups** → check → **Apply** (or channel editor → backup select) |
| 9 | Review progress | 0–1 | **0** (**1** for per-channel detail) | People roster progress, Profiles `completed / target`, channel `completed / target` |

Net: the two capabilities that previously forced the owner out of `/team` (schedules,
channel-scoped tasks) drop from 5 and 4 clicks to 3; the person/profile drill-downs
become inline instead of navigations; target editing keeps a 1-click path via the
deep link and now writes through the one canonical service.

## Gates preserved

- Tenant isolation: every read is org-scoped (`loadTeamWorkspace`, `/api/admin/work-setup`);
  the page still starts with `requireTeamContext()`.
- Role gates: the editor renders only when `canManageTargets` (`canPerformTeamAction(actor,'target.edit')`),
  the channel-task action only when `canManageTasks`, channel creation only when
  `canManageProfiles`, assignment controls only when `canAssign`. Viewers get read-only
  progress. Pinned by `tests/v16-team-inline-management.test.ts`.
- Sender provenance / communication suppression: untouched; tasks still go through
  `POST /api/team/tasks` and assignments through `POST /api/team/assignments`.
- Target authority: `team-command-center.tsx` no longer calls `/api/admin/targets`;
  the only target writer on the hub is `ChannelTargetEditor` → `POST /api/admin/work-setup`.

## Tests

`pnpm exec vitest run tests/v16-team-inline-management.test.ts` → 8 passed.
Regression set also green: `team-workspace`, `team-operating-contracts`,
`team-command-center`, `v15-channel-target-editor-dom`, `qa-command-centre`,
`team-profiles`, `v15-channel-target-math` (103 passed).
`pnpm exec tsc --noEmit` clean; changed files lint with 0 errors (3 pre-existing
warnings in untouched lines of `team-workload-table.tsx`); `pnpm build` green.

## Integration notes for the orchestrator

1. **WS2 — schedule `overrides` (needed for capability 6 to persist).**
   `ChannelTargetEditor` already sends `overrides: TargetOverride[]` on every save
   (`src/lib/targets/schedule.ts` is the contract). On this branch
   `saveWorkSetup`/`POST /api/admin/work-setup` ignores it, so a pause or one-day
   exception is applied client-side for the session but lost on reload. WS2 must
   accept and persist `overrides` and return the stored overrides from the GET
   payload. No Team change required; the editor starts from `[]` when GET omits them.
2. **WS2 — confirm `presets` / `catalog` stay top-level in the GET payload.**
   The editor now reads them from there (they already exist in V15). No change needed.
3. **WS3 — active-rep helper.** `listActiveAssignableReps` / `isActiveRep` do not exist
   on this branch. Team keeps using `assignableReps` from `src/lib/operations/page-context.ts`,
   which already filters `active = true`, so inactive reps never appear as assignable.
   When WS3 lands, switch `options.reps` in `loadTeamWorkspace` to
   `listActiveAssignableReps(ctx.client, ctx.auth.orgId)` for the single authority.
   No blocker.
4. **WS3 — transfer endpoint** is not consumed by this workstream (no transfer UI added).
5. **Build environment.** `pnpm build` fails in `/tmp/v16/team` with
   `Symlink [project]/node_modules is invalid, it points out of the filesystem root`
   because `node_modules` is a symlink to the main repo. `next build --webpack` also
   fails on an unrelated `node:crypto` import. Build was verified by temporarily
   replacing the worktree symlink with a hard-linked copy of the main repo's
   `node_modules` (same volume, 868 MB); the orchestrator should build from a checkout
   whose `node_modules` resolves inside the project root, or after merging to a root
   worktree.

## Skipped

- No URL sync on expand/collapse (deep links are inbound only).
- No transfer UI, no new tables, no changes outside the WS1 ownership matrix.
