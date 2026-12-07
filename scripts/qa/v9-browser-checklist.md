# Relay V9 — browser QA checklist

Ten journeys over the local disposable stack. Never run these against production.

## 1. Start the stack

```bash
# Local disposable DB (already migrated + seeded)
psql -U mac -p 5433 -d relay_local_mac -c '\dt'

# Dev server. .env.local sets RELAY_DB_PROVIDER=postgres,
# RELAY_AUTH_PROVIDER=aiven, DATABASE_URL / SERVICE_DATABASE_URL -> 5433,
# NEON_AUTH_COOKIE_SECRET, NEXT_PUBLIC_APP_URL=http://localhost:3000.
pnpm dev                     # http://localhost:3000
```

## 2. Seeded login

Local `neon_auth` users already exist on `relay_local_mac`; password `scout-dev-password`.
Login fields: `#login-email`, `#login-password`.

| Role | Email |
| --- | --- |
| Owner / admin | `aneeb@scout.dev` |
| Admin | `hassan@scout.dev` |
| Rep | `madiha@scout.dev`, `ahmad@scout.dev`, `dawood@scout.dev` |

Hosted/CI seed (idempotent; creates auth users, reps, voice profiles):

```bash
SUPABASE_SERVICE_ROLE_KEY=... NEXT_PUBLIC_SUPABASE_ANON_KEY=... NEXT_PUBLIC_SUPABASE_URL=... \
  node scripts/seed-dev-users.mjs          # SCOUT_DEV_PASSWORD overrides the default
```

Seed one submitted exercise so the manager queue is non-empty (disposable):

```bash
psql -U mac -p 5433 -d relay_local_mac -c "insert into training_progress (organization_id, rep_id, exercise_id, status, completed_at) values ('11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000003','d1-e1','submitted', now()) on conflict (organization_id, rep_id, exercise_id) do nothing;"
```

## 3. Journeys

1. **Knowledge edit → downstream** — `/admin/knowledge`: edit an approved capability, save, then open `/facts` and a lead dossier. Expect the edited wording downstream, never an AI rewrite.
2. **Discovery → dossier** — `/prospect`: run a saved discovery search, open the best candidate dossier. Expect provenance (source, freshness, relevance) on every claim.
3. **Dossier → lead** — open a dossier, convert to lead, land on `/leads/[id]`. Expect evidence carried over and no invented facts.
4. **Lead through Today** — `/dashboard`: find the lead in Today, complete its next action, record the outcome. Expect the queue to reorder by priority.
5. **Proposal with approved proof** — `/upwork/[id]` (or a lead): generate a proposal, attach an approved proof item from `/facts`. Expect only approved claims to be usable.
6. **Training submit / review** — as `madiha@scout.dev` open `/training`, submit `d1-e1`; as `aneeb@scout.dev` open `/team/training`, score it. Expect the score null until reviewed.
7. **Executive brief** — open the executive brief surface (owner `src/lib/executive`; route lands with that agent). Expect deterministic aggregation over stored records, no model call, no fabricated numbers.
8. **Won → handoff** — mark a lead won, open `/admin/handoff`. Expect handoff artifacts derived from the real pipeline.
9. **Market → Studio** — `/content/growth`: open a ranked trend, generate a brief/draft in `/content`. Expect the trend source and freshness visible on the draft.
10. **Manager review queue** — as `aneeb@scout.dev` open `/team/training`: the queue lists `d1-e1` for Madiha, oldest first, with days waiting; Refresh recovers from an error; empty state shows when nothing is submitted.

## 4. Pass bar

Each journey: no console errors, no invented facts, no cross-org data, mobile (<768px) usable.
