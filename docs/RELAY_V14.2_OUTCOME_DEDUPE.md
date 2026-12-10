# V14.2 — historical outcome dedupe (evidence only)

## Why

V14.1 added `outcomes.event_key` and a partial unique index
(`20261220010000_v141_outcome_event_key.sql`), so new outcome writes are
idempotent. Rows written before that migration have `event_key IS NULL` and can
hold several rows for one real event — the same reply recorded by the LinkedIn
paste and the email webhook. Production had 32 rows for 19 replied leads.

Those rows are history. This process describes them; it does not change them.

## The canonical key

One real outcome event is `(lead_id, stage, UTC calendar day)`, stored as
`event_key = lead_id:stage:YYYY-MM-DD`. A group with more than one row for the
same key is a duplicate group. The keeper is the earliest `occurred_at`, then the
lowest `id`; the rest are foldable.

## Audit (read-only)

```bash
# From a JSON snapshot (no database, no writes):
npx tsx scripts/qa/v142-outcome-dedupe-dryrun.mts /path/to/outcomes.json

# Or read the database directly (SELECT only):
RELAY_DDL_DATABASE_URL=postgres://... npx tsx scripts/qa/v142-outcome-dedupe-dryrun.mts --db
```

The projection is the committed module `src/lib/sales/outcome-dedupe.ts`
(`buildOutcomeDedupePlan`). The plan reports `mutatesHistory: false` and the
script performs no `insert`, `update` or `delete`.

## If a dedupe is ever approved

It is a separate, logged, reversible data migration — not part of this workstream:

1. Back up `outcomes` (a table snapshot or a logical backup).
2. In one transaction, delete the foldable ids named by the plan, keeping the
   keeper.
3. Record the migration version and the exact id list in the deploy log.
4. Verify `select count(*) from outcomes` and re-run the dry-run: 0 groups.

Never backfill `event_key` on historical rows to force the unique index; that
would rewrite history and could collide on rows the plan did not group.
