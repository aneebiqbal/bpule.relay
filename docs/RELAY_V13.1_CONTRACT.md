# V13.1 — Shared contracts (read before implementing)

Baseline `bd2bd5c5` (PR #103). These contracts are fixed so parallel agents integrate
without conflicts. Do not change a contract without reporting it.

## 1. Communication-preference learning contract (Agents 2 and 5)

New migration `supabase/migrations/20261215010000_v131_communication_preferences.sql`:

- Table `communication_preferences`
  - `id uuid pk`
  - `organization_id uuid not null` (RLS)
  - `profile_id uuid null` (sending profile scope; null = org-wide)
  - `channel text null` (linkedin|upwork|email|inbound; null = any)
  - `objective text null` (commercial objective; null = any)
  - `category text not null` (one of the feedback categories)
  - `preference text not null` (bounded, <= 500 chars)
  - `source_feedback_id uuid null` (audit link to `message_feedback.id`)
  - `status text not null default 'ACTIVE'` (ACTIVE|REVOKED)
  - `created_by uuid not null`, `created_at timestamptz default now()`
  - `revoked_at timestamptz null`, `revoked_by uuid null`
  - `evidence jsonb null`
- Unique active preference per `(organization_id, profile_id, channel, objective, category, preference)` —
  implement as a partial unique index `where status = 'ACTIVE'`.
- Index `(organization_id, status, profile_id, channel, objective)`.
- Org RLS, no delete policy (revoke, do not delete).

Service `src/lib/relay/learning.ts` exports:

```ts
export type LearningCategory =
  | 'wrong_identity' | 'wrong_company' | 'generic' | 'poor_relevance'
  | 'unsupported_claim' | 'missed_opportunity' | 'unnecessary_pitch'
  | 'incorrect_tone' | 'excessive_length' | 'incorrect_next_action'

export async function recordCommunicationPreference(client, auth, input: {
  profileId?: string | null; channel?: string | null; objective?: string | null
  category: LearningCategory; preference: string; sourceFeedbackId?: string | null
}): Promise<{ ok: true; id: string; created: boolean } | { ok: false; error: string }>

export async function retrieveCommunicationPreferences(client, auth, filter: {
  profileId?: string | null; channel?: string | null; objective?: string | null
  limit?: number // default 5, max 20
}): Promise<Array<{ id: string; category: LearningCategory; preference: string }>>

export async function revokeCommunicationPreference(client, auth, id: string): Promise<{ ok: boolean }>
```

Rules:
- Only ACTIVE preferences are retrieved; scoped by org and by the most specific match
  (exact profile/channel/objective first, then null-weighted org-wide).
- Bounded: default 5, max 20; total rendered chars <= 800.
- Never retrieve REVOKED rows into a prompt.
- Recording from an approved feedback is idempotent on `source_feedback_id`.

Injection point: `src/lib/ai/brief.ts` renders a bounded `Learned preferences:` line from
`retrieveCommunicationPreferences`, scoped to the brief's profile/channel/objective.
`draft-stream.ts` passes `skipCache: true` already; the brief is rebuilt per generation,
so a new preference applies on the next generation without a cache purge.

## 2. Feedback categories (Agent 1)

The rep flag control uses the `LearningCategory` values above plus a free-text reason.
The manager review records `approvedText` + `coachingNote` (existing columns).

## 3. Outcome metrics (Agent 3)

Reuse `message_feedback` for flag/approval rates, `relay/edit-learning.ts` for edit rate,
`assigned_tasks` for coaching completion, and the existing revenue-intelligence
outcome authorities. Do not create a second outcome table.

## 4. Release (Agent 6)

`0044`/`0079`/`0080` verdicts from V13 stand, but Agent 6 must re-verify against any
newly available evidence and ensure the deploy procedure cannot silently omit the
`0044` hand-run correction.

---

# V13.1 integration log & measured results

Baseline `bd2bd5c5` (PR #103). PR #102 and #103 are both MERGED; `main` = `0dd96fc2`.
Production `/api/version` = `80e874a0` (V7.2); deploy idle. No production credentials.

## Delivered
- **A1 feedback workflow:** rep flag control on outbound messages (10 categories + short
  reason) in the conversation workspace; manager queue + append-only review history; approved
  alternative + coaching note; rep notification; canonical REVIEW task link; approve→preference hook.
- **A2 canonical learning:** `communication_preferences` table + service (bounded, ACTIVE-only,
  most-specific scope, revoke-not-delete, idempotent on `source_feedback_id`); brief renders a
  bounded `Learned preferences:` line; wired into the live draft route.
- **A3 outcome intelligence:** flag rate, approval rate, recurring problems, coaching completion,
  commercial progression; `message_feedback` uniqueness scoped to `signal_type` so a human
  preference and a business outcome can coexist without overwriting.
- **A4 security:** append-only `message_feedback_reviews` (self-attributed insert, no update/delete);
  audit-first review; race-safe flag insert. Findings F1–F9 in `RELAY_V13.1_SECURITY.md`.
- **A5 benchmark:** 7-case held-out fixture + 17-test harness; LIVE paired run green.
- **A6 release:** `0044` pre-flight guard in `deploy.yml` + `scripts/release/v13-preflight-0044.mjs`;
  per-migration re-verified; rollback documented.

## Measured
- **Learning loop (LIVE, real generation):** relevant prospect gains the approved improvement
  (marker applied, prompt grows); unrelated profile and cross-org prompts do NOT receive it;
  revoke shrinks the prompt back. **17/17** harness tests.
- **End-to-end browser:** rep flags → manager approves with coaching → rep sees review → rep
  completes the coaching task; preference row recorded ACTIVE + linked; audit row written.
- **Suite:** 7437 passed / 0 failed / 52 skipped; tsc clean; eslint 0 errors; build green.
- **Browser:** desktop 11/11 + mobile 11/11 (composer, controls, details, product lifecycle,
  executive intelligence, feedback learning loop, authorization).

## Owner actions (exact, stated once)
1. Merge the V13.1 PR.
2. Set `RELAY_SKIP_MIGRATIONS=0044,0079,0080` in `/home/deploy/apps/relay/.env.production`
   (the new pre-flight fails the deploy if `0044` is pending and uncorrected).
3. Confirm `VPS_SSH_KEY`/`VPS_HOST`/`RELAY_DDL_DATABASE_URL`/SSL CA.
4. Aiven snapshot/PITR, then `pnpm qa:release && pnpm qa:manifest`.
5. Dispatch `Deploy Relay` with `I APPROVE` + merged `main` tip; verify `/api/version.sha`.
6. Rollback: `RELAY_SKIP_MIGRATIONS=1` + re-dispatch `release_sha=80e874a0…`; migrations are
   additive/relaxing and are NOT reversed by an app-SHA rollback (needs Aiven PITR).
