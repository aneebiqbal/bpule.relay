# V15 — Channels & Daily Targets (Agent 4)

Status: implemented on `feat/v15-channels`. Scope: `src/app/(app)/admin/channels/**`,
`src/lib/targets/**`, `src/lib/coverage/**`, `src/components/team/channel-target-editor.tsx`.

## What shipped

| File | Purpose |
|---|---|
| `src/components/team/channel-target-editor.tsx` | Reusable inline target editor for ONE channel identity. Documented props contract (below). |
| `src/app/(app)/admin/channels/page.tsx` | Admin channel surface: directory of every channel identity → target editor, plus the existing execution catalog. |
| `src/app/(app)/admin/channels/[identityId]/page.tsx` | One channel: seats, inline numeric targets, custom activity types, 7-day working schedule, pause/exception. |
| `src/lib/targets/caps.ts` | Hard daily ceilings + warnings against the existing per-rep send ceilings. |
| `src/lib/targets/schedule.ts` | Pure effective-dated resolution: working days, pauses, one-day exceptions. |
| `tests/v15-channel-target-math.test.ts` | 15 tests: caps, effective dating, pause/exception, working-day windows, requirement math. |
| `tests/v15-channel-target-editor-dom.test.ts` | 7 tests: real static render of the editor; inline inputs, custom activity, schedule, no password field. |
| `docs/v15/channels-editor-dom.html` | The exact rendered DOM used as evidence (8361 bytes). |

## Data flow (canonical, no second store)

```
revenue_identities  ──1:1──▶  channel identity (the plan owner)
      │
      ├── daily_target_plans        one active requirement per (identity, activity),
      │                             effective_from / effective_until / active
      ├── daily_plan_allocations    optional per-operator share of that one requirement
      └── daily_accountability      who actually completed what, per business date
```

The editor reads the canonical Work Setup payload (`GET /api/admin/work-setup`) and writes
through the ONE canonical path (`POST /api/admin/work-setup`, `saveWorkSetup`). It never
writes `daily_target_plans`, `daily_plan_allocations` or `daily_accountability` directly,
so it cannot create a parallel target store. `src/lib/targets/plan-model.ts` remains the
requirement authority: one lane is one requirement no matter how many operators contribute.

History is preserved by construction: a target change updates the **active** plan lane;
`daily_accountability` rows are contribution truth and are never rewritten. A pause or
one-day exception is a dated intent (`TargetOverride`), so it changes only the dates it
names — `resolveLaneSchedule` on `2026-03-09` and `2026-03-11` is untouched by an override
on `2026-03-10` (tested).

## Props contract — `ChannelTargetEditor`

```ts
export interface ChannelTargetEditorProps {
  identityId: string                        // required, revenue_identities.id
  row?: ChannelTargetRow                   // structural subset of WorkSetupRow;
                                            // seeds the draft on mount. Omit it and the
                                            // editor GETs /api/admin/work-setup itself.
  reps?: Array<{ id: string; name: string }>// seat pickers
  onSave?: (input: ChannelTargetSaveInput) => Promise<ChannelTargetSaveResult>
  onSaved?: (result: ChannelTargetSaveResult) => void
  showSeats?: boolean                       // default true
  showSchedule?: boolean                    // default true (7-day strip + pause/exception)
  compact?: boolean                         // default false; hides account meta for tables
  className?: string
  businessDate?: string                     // 'YYYY-MM-DD' schedule anchor
  policy?: OperatingPolicy | null           // org working days
  account?: { label?: string | null; url?: string | null; identifier?: string | null }
}
```

Save input (forward-compatible with the canonical API):

```ts
{ identityId, primaryRepId, operators, backups, targets,
  allocations, expectedRevision, overrides?: TargetOverride[] }
```

`overrides` (pauses / one-day exceptions) is forwarded so the canonical write path can
persist it when it grows dated-override support. An API that ignores the field still saves
the base lanes. **No password field exists** — the editor only ever renders account
identifier/URL, never credentials.

Embedding for Agent 2 (Team) / Agent 3 (Profiles):

```tsx
<ChannelTargetEditor identityId={channel.identityId} showSeats={false} />
```

## Caps

`src/lib/targets/caps.ts` is a pure guardrail layer above the plan, not a new store:

- `ACTIVITY_CAPS` — hard daily ceilings (`connection_request` 50, `application` 50,
  `followup` 20, `proposal` 20, `dm`/`email`/extraction 100, `other` 200). Unknown
  owner-defined activities get `DEFAULT_ACTIVITY_CAP` (200), so a custom type is never
  blocked by a missing entry.
- `clampTargetCount` rounds and bounds; invalid/negative becomes 0 (no target).
- `findCeilingWarnings` compares against the **existing** per-rep send ceilings
  (`dailyConnectionSendLimit` default 20, `dailySendLimit` default 15) and warns — a
  manual target above them is allowed, an automated send is not.
- Targets are manual work goals. Nothing here or in the editor performs an external send,
  application or platform write.

## Schedules

`src/lib/targets/schedule.ts` (pure, no clock):

- `isLaneEffectiveOn` — inclusive `effective_from` / `effective_until`, `active` gate.
- `resolveLaneSchedule` — precedence: dated override → effective plan → none. A pause
  (`targetCount: null`) and an inactive lane contribute nothing.
- `resolveScheduleDay` / `resolveSchedule` — per-date requirement = Σ(targetable, non-null).
- `isWorkingDay` / `nextWorkingDay` / `workingDatesBetween` — org `workingDays` policy,
  Mon–Fri fallback.
- `pauseLane` / `setLaneException` / `summarizeOverrides`.

## Measured interactions (from the real rendered DOM)

Evidence: `docs/v15/channels-editor-dom.html` (static render of the actual component,
`businessDate=2026-12-11`). Counts below are DOM facts, not estimates.

| Action | Measured | Navigation |
|---|---|---|
| **Change a daily target** | click the lane input, type, `Enter`/blur → `commitLane` → one `POST /api/admin/work-setup`. **3 interactions.** | **0** — no route change, no page reload |
| **Add a custom activity type** | open the `Add activity type` select, choose → `addActivity` → save. **2 interactions.** | 0 |
| **Pause / one-day exception** | click a day cell, type the override (or click `pause`) → `setDayTarget`/`togglePause` → save. **2 interactions.** | 0 |
| **Pick operator / backup** | change the select, blur → save. **2 interactions.** | 0 |
| **Open a channel** | click its card on `/admin/channels` → `/admin/channels/[identityId]`. **1 click.** | 1 (intended) |

DOM facts from the render: `type="number"` × 3 (one per lane), `<button>` × 7 (the day
strip), `<select>` × 3 (operator, backup, add-activity), `type="password"` × 0.

Lane row (verbatim):

```html
<div class="flex items-center justify-between gap-3 rounded-lg border border-line bg-bone-raised px-3 py-2">
  <div class="min-w-0"><p class="truncate text-[12px] text-ink">Connections</p>
  <p class="text-[10px] text-stone">targetable · cap 50 · done 12</p></div>
  <div class="flex items-center gap-1.5">
    <input aria-label="Daily target for Connections" type="number" min="0" inputMode="numeric"
           class="... w-20 text-right" value="30"/><span class="text-[10px] text-stone">/day</span>
  </div>
</div>
```

Day cell (verbatim; `72` = the resolved requirement for that date):

```html
<button type="button" aria-label="Schedule for 2026-12-11" class="...">
  <span class="block text-[9px] uppercase tracking-wide opacity-70"></span>
  <span class="block text-[11px] tabular-nums">12-11</span>
  <span class="block text-[11px] font-medium tabular-nums">72</span>
</button>
```

### Add channel (owned by Agent 3 — integration)

Adding a **channel identity** lives in the Profiles wizard (`add-profile-wizard.tsx`, Agent 3),
not in Agent 4's surface. Measured from that wizard's source, the flow is:

| Step | Control | Interactions |
|---|---|---|
| Select type | channel checkbox (`Channels` step) | 1 click |
| Enter details | `<Channel> identity name` field | 1 field |
| Optional detail | `Title` field | 1 field |
| Continue | `Continue` button | 1 click |
| Assign / save | rep select → final save | 2 clicks |

That is the canonical "select type, enter details, save" flow and the only place a new
`revenue_identities` row is created. Agent 4 does not duplicate it. Once the identity exists,
`/admin/channels` lists it and `/admin/channels/[identityId]` edits its targets.
**Integration need:** Agent 3 should link each channel row to `/admin/channels/[identityId]`
(or embed `ChannelTargetEditor` with `showSeats={false}`).

## Tests

```
tests/v15-channel-target-math.test.ts        15 passed
tests/v15-channel-target-editor-dom.test.ts   7 passed
```

Run together with the existing target regressions (52 passed total):
`target-plan-contracts`, `default-targets`, `targets-missing-add`, `targets-assignment`.

## Verification

- `pnpm exec tsc --noEmit` — clean.
- `eslint` on every changed file — 0 errors, 0 warnings.
- `next build` — compiled successfully; routes `/admin/channels` and
  `/admin/channels/[identityId]` present.

## Integration notes for the orchestrator

1. **Durable dated overrides.** `TargetOverride` is forwarded in the save body, but
   `saveWorkSetup` / `POST /api/admin/work-setup` (not Agent 4 files) currently ignores
   unknown fields, so pauses/exceptions are planning-time only in this branch. To persist
   them, extend `WorkSetupInput` + `saveWorkSetup` to accept `overrides` and store them
   effective-dated. The pure resolver in `src/lib/targets/schedule.ts` is the contract to
   implement against; `load-plan-progress.ts` is Agent 4-owned and can merge them.
2. **WhatsApp.** `RevenueIdentityChannel` has `linkedin | email | upwork | direct_apply |
   easy_apply | other` (shared file). WhatsApp maps to `other` today; adding a real
   `whatsapp` value is a shared domain change and belongs with the orchestrator/Agent 1.
3. **Cross-surface parity.** `getAccountabilityLedger` (`src/lib/execution/accountability.ts`)
   is the other canonical plan read. If dated overrides are persisted, merge them there too
   so Work Setup, Team Today and the editor agree.
4. **`/admin/channels/[identityId]` auth** uses `requireProductAdmin()`, matching
   `/admin/targets` (Work Setup). Agent 2/3 embeds should pass a `row` they already loaded
   so no extra fetch is needed.
5. **Screenshots.** A full-app screenshot needs a provisioned org + database; this branch
   verified the DOM by rendering the real component instead. No production writes, no
   external sends, no real applications were performed.

## Blockers

- None blocking. Dated-override persistence (note 1) is the only functional gap, and it is
  outside Agent 4's file ownership.
