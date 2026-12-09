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
