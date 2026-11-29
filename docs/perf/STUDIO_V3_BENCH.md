# Studio V3 Performance Benchmark

Measured 2026-11-29 against the disposable local Postgres (`127.0.0.1:5439/relay_staging_local`)
and a single Next.js dev server on `127.0.0.1:3310` (`DATABASE_POOL_MAX=12`, `RELAY_DB_PROVIDER=postgres`,
`RELAY_AUTH_PROVIDER=aiven`). Raw JSON: `docs/perf/studio-v3-raw-*.json`.

Harness (new, no application code changed):

```bash
node scripts/qa/perf-fixtures.mjs                 # isolated org, 5 users, 4 personas, 10 drafts
node scripts/qa/perf-studio-v3.mjs research  --base http://127.0.0.1:3310
node scripts/qa/perf-studio-v3.mjs ideas     --base http://127.0.0.1:3310
node scripts/qa/perf-studio-v3.mjs ideasCold --base http://127.0.0.1:3310
node scripts/qa/perf-studio-v3.mjs researchRace --base http://127.0.0.1:3310
node scripts/qa/perf-studio-v3.mjs images    --base http://127.0.0.1:3310
node scripts/qa/perf-studio-v3.mjs autosave  --base http://127.0.0.1:3310
node scripts/qa/perf-studio-v3.mjs mixed     --base http://127.0.0.1:3310 --seconds 60 --server-pid <next-server pid>
```

App start (the documented command plus `--webpack`; a second `next dev` instance is refused by
Next's `.next/dev/lock`, so an isolated copy of the repo was used to avoid the shared port-3300
instance used by another session):

```bash
DATABASE_URL=postgres://relay_app:relay_app_cert_632@127.0.0.1:5439/relay_staging_local \
SERVICE_DATABASE_URL=postgres://mac@127.0.0.1:5439/relay_staging_local \
RELAY_DB_PROVIDER=postgres RELAY_AUTH_PROVIDER=aiven DATABASE_SSL=false \
NEXT_PUBLIC_APP_URL=http://localhost:3310 BETTER_AUTH_TRUSTED_ORIGINS=http://localhost:3310 \
DATABASE_POOL_MAX=12 SERVICE_DATABASE_POOL_MAX=2 \
nohup npx next dev -p 3310 --webpack > /tmp/dev-perf-3310e.log 2>&1 &
```

**Environment caveats (read before trusting absolute numbers).**

- The host was shared and heavily loaded throughout (`load average` 50+ on 14 cores; other
  Next/webpack/Ollama processes running). Latencies are noisy; treat them as order-of-magnitude.
- `next dev` (webpack) is not a production build: RSS and compile spikes are inflated.
- The OpenAI chat/embedding key in `.env.local` was out of credits and rate-limited during the run
  (`429 You have no credits remaining`, providers `skipped_unhealthy`). AI brief generation
  therefore fell back to deterministic ideas and reported `cost = 0`. The separate
  `OPENAI_API_KEY_IMAGE` key worked, so image costs are real.
- One environment defect was found and repaired in the disposable DB only:
  `content_research_runs` had **no INSERT/UPDATE/DELETE grant for `relay_app`** (only SELECT), so
  every research POST returned `502 {"error":"[object Object]"}`. Fixed with
  `grant select, insert, update, delete on table public.content_research_runs to relay_app;`.
  A freshly bootstrapped database can reproduce this; the migration relies on default privileges
  that did not apply to this table.

---

## 1. Research run wall-clock (`POST /api/content/research`)

Two fresh runs per profession (unique query each time; no cache reuse).

| profession | run | wall-clock | status | sources / findings |
|---|---|---:|---|---|
| hr | 1 | 8,891 ms | succeeded | 4 / 4 |
| hr | 2 | 5,570 ms | succeeded | 4 / 4 |
| recruiting | 1 | 31,053 ms | **failed** (no reachable source) | 0 / 0 |
| recruiting | 2 | 10,445 ms | succeeded | 2 / 2 |
| marketing | 1 | 6,427 ms | succeeded | 23 / 5 |
| marketing | 2 | 3,386 ms | succeeded | 23 / 5 |
| software-engineer | 1 | 34,519 ms | succeeded | 2 / 2 |
| software-engineer | 2 | 32,373 ms | succeeded | 2 / 2 |

Per-stage progress (observed by polling the durable row during the run; poll granularity was
limited by host load, so "start" of the first observed stage includes auth + persona lookup):

- `PLAN`: 2–63 ms.
- `SEARCH`: dominates. software-engineer run 1: started at 62 ms, done at 34,513 ms → **34.45 s of
  a 34.52 s wall (99.8%)**. hr run 2: 5.42 s of 5.57 s (97%). marketing run 1: SEARCH from 62 ms
  with the whole run ending at 6.43 s.
- `RETRIEVE` / `VERIFY` / `CLUSTER` / `RANK`: **< 100 ms** in every run where the tail was
  observable (e.g. hr run 2: CLUSTER 5,487→5,557 ms, RANK 5,557 ms→end).
- Failure mode: when every feed fails, SEARCH retries 3× per source (200 ms/400 ms backoff) and
  then the run fails honestly with `No sources reachable … No results were fabricated`
  (recruiting run 1, 31 s).

Provider cost: **none exposed**. This path performs HTTP RSS/Atom + trend-adapter fetches only;
there is no AI call and no cost field.

Independent feed probe (curl, 8 s timeout): shrm 200/2.74 s, hrexecutive 403, linkedin talent
404, hubspot 301, marketingweek 403, adweek 200/0.56 s, cxl 403, socialmediaexaminer 200/0.63 s,
arstechnica 200/1.96 s, theregister 302. Several "high-evidence" feeds reject the fetcher, which
is why some professions return few sources or fail outright.

## 2. Concurrent idea/brief generation

Endpoint `POST /api/content/intelligence/v2/daily-brief`, same persona, all requests fired together.
18 warm requests across 6 rounds:

| round | n | latencies (ms) | HTTP | briefs created | fallbacks |
|---|---:|---|---|---:|---:|
| A | 1 | 13,383 | 200 | 1 | 0 |
| A | 3 | 9,648 / 9,830 / 9,967 | 200 ×3 | 3 | 0 |
| A | 5 | 9,668 / 9,965, then 67 / 67 / 68 | 200 ×5 | 2 | 3 |
| B | 1 | 11,445 | 200 | 1 | 0 |
| B | 3 | 9,488 / 10,684, then 53 | 200 ×3 | 2 | 1 |
| B | 5 | 10,319–10,376 (×4), then 90 | 200 ×5 | 4 | 1 |

- Every request returned **HTTP 200**. Losers of the unique-brief race are caught and answered
  from an existing/emergency brief (`fromFallback: true`, ~3 ideas), so a client cannot tell it
  received stale content instead of a fresh generation.
- `daily_brief_persona_date_ver_idx` rejected **8** inserts across the run (server log:
  `duplicate key value violates unique constraint "daily_brief_persona_date_ver_idx"`).
- Cost: response `cost` and `generation_cost_usd` were `0` for every brief because the AI
  provider was unavailable. No real generation cost could be measured here.

Cold-research variant (all prior research rows deleted, so all five must race to start research):

| latency (ms) | result |
|---:|---|
| 17,589 | full generation, research `succeeded` (21 sources, 5 findings) |
| 12,347 | generated brief, research `failed` (rejected by one-running index) |
| 945 / 944 / 944 | fast `fromFallback` responses, no research attached |

Exactly **one** `content_research_runs` row was persisted; four requests lost the race.

Concurrent `POST /api/content/research` for the same persona (5 at once):

| result | latency |
|---|---:|
| 1 × 200 (run executed, failed on unreachable feeds) | 32,970 ms |
| 4 × 502 `[object Object]` (rejected by `content_research_runs_one_running`) | 41–42 ms |

So the one-in-flight research index **rejects** duplicates; it does not queue or reuse them on
this route. Inside the daily-brief route the rejection is swallowed (`research.status: "failed"`)
and idea generation continues. The error is opaque because a plain DB error object is stringified.

## 3. Image generation (`POST /api/content/intelligence/v2/daily-brief/image`)

| workload | latency (ms) | HTTP | quota after | bytes returned |
|---|---:|---|---:|---:|
| 1 request | 37,050 | 200 | 1 / 20 | 3,037,802 |
| 3 concurrent | 31,998 / 34,430 / 35,082 | 200 ×3 | 4 / 20 | ~3.0–3.1 MB each |
| idempotency repeat | 32,625 (first) / **21** (second, 409) | 200 / 409 | 5 / 20 unchanged | — |

Provider cost from `content_image_generation_logs` (model `gpt-image-1.5`, `estimated = true`):
**$0.2034, $0.2037, $0.2039, $0.2040, $0.2043 → avg $0.2039/image**.

Daily counter behaves: `reserved_count` rose 1 → 4 → 5, reservations all ended `committed`;
a repeated idempotency key returns 409 without charging. No provider failure occurred, so the
release-on-failure path (refund) was not exercised.

## 4. Draft autosave (`PATCH /api/content/drafts/[id]`)

| workload | p50 | p95 | max | statuses |
|---|---:|---:|---:|---|
| serial, 20 saves, one draft | 15 ms | 66 ms | 66 ms | 200 ×20 |
| 10 writers × 10 rounds, different drafts (100 saves) | 54 ms | 59 ms | 62 ms | 200 ×100 |
| 10 simultaneous saves, same draft, no `expectedUpdatedAt` | 68 ms | 70 ms | 70 ms | 200 ×10 (last-write-wins) |
| 10 simultaneous saves, same draft, identical `expectedUpdatedAt` (30 writes) | 52–58 ms | ≤60 ms | 60 ms | **17 × 200, 13 × 409** |

Concurrency limit is not the issue (10 writers are fine). Correctness is: the optimistic-concurrency
guard in `updateContentDraft` reads `updated_at` and then updates in a separate statement, so
concurrent writers that all read the same value all pass the check. With an identical
`expectedUpdatedAt`, 17/30 writes succeeded instead of 1/30 — **lost updates**. Fix is an atomic
conditional update (`UPDATE … WHERE id = ? AND updated_at = ?`) or `SELECT … FOR UPDATE`.

## 5. Five authenticated users, mixed workload, 60 s

Five real sessions (`perf-u1..u5@example.com`) looping GET `/api/me/status`, GET draft, PATCH draft,
GET research, GET daily-brief.

| metric | value |
|---|---:|
| total calls | 10,306 (all HTTP 200) |
| 5xx / errors | 0 |
| per-user calls | 1,942–2,528 |
| per-call latency | avg 24–31 ms, max 249–272 ms |
| Next process CPU | ~100–130% sustained (≈1.1–1.3 cores); peaks 214% during recompiles |
| Next process RSS | 430 MB start → peak 1.70 GB (webpack dev, incl. compiled routes) |
| Postgres `relay_app` connections | 12 (= `DATABASE_POOL_MAX`), non-client waits peak 6 |
| queueing / 5xx | none observed |

A separate 20-writer probe held the pool at exactly 12 connections with no checkout failures
(`DATABASE_POOL_QUEUE_MS` 15 s never tripped).

## 6. Worker restart / recovery

1. Started a software-engineer research run, killed `next-server` 3 s in (during `SEARCH`).
2. Persisted row after the kill: `status = running`, stages `PLAN done`, `SEARCH running progress 0`.
3. Restarted the server. `GET /api/content/research?personaId=…` returned the persisted `running`
   run with its partial stage vector — **state survives the process**.
4. New `POST` immediately after restart → **502** (`content_research_runs_one_running`).
5. After ageing the row past `MAX_RUNNING_AGE_MS` (15 min): `POST` still **502**, and
   `GET …&start=1` still returned the stale `running` row (that path only starts a run when no row
   exists at all).
6. Manually marking the row `failed` → next `POST` returned 200 in 8.7 s (the run itself failed on
   unreachable feeds, as usual).

**Conclusion:** the interrupted run is durable and readable, but it is never resumed and never
reaped. A crashed run leaves a `running` row that blocks every new run for that persona until
someone edits the row. There is no startup sweep, and `runPersonaResearch`'s 15-minute age check
cannot clear it because the initial insert still collides with the stale row.

---

## Demonstrated bottleneck

1. **External feed fetch is the dominant latency and flakiness source.** `SEARCH` is 97–100% of
   research wall-clock; dead/403 feeds turn a 6 s run into a 31 s failure via 3 retries per source.
2. **Concurrency guards reject rather than queue.** The research index answers duplicate concurrent
   runs with an opaque 502 in ~42 ms; the brief unique index answers with a silent stale fallback.
3. **Autosave optimistic concurrency is racy** (17/30 concurrent writers succeed instead of 1/30).
4. Not demonstrated as bottlenecks at the tested scale: Postgres pool (12) and image daily counter.

## Recommended concurrency limits for a small VPS

| resource | recommendation | basis |
|---|---|---|
| research runs | 1 per persona (enforced); ≤2 globally | network-bound SEARCH; extra concurrent runs are rejected anyway |
| AI brief generation | ≤2 concurrent per persona, ≤3–4 per org | n=5 produced 40–60% stale fallbacks; provider 429s appear quickly |
| image jobs | ≤2–3 concurrent per org; keep the 20/day cap | 3 concurrent showed no latency degradation; $0.204/image, 32–37 s each |
| draft autosave | unlimited across drafts; exactly one writer per draft **or** atomic conditional update | 10 writers p95 59 ms; same-draft races lose updates |
| DB pool | 12 per Next instance (matches `.env.local`); divide if pm2 runs >1 instance | 12 observed, no exhaustion; Aiven allows 100 |
| stuck research rows | add a startup reaper for `running` older than 15 min, or make reclaim atomic | crash test showed permanent blockage otherwise |

Items to fix (not changed here, per instructions): opaque research-race error serialization;
silent `fromFallback` 200s; racy draft version check; missing reaper; `relay_app` write grants on
newly migrated tables.

**Follow-up applied 2026-11-29 (release commit `0b74d930` + `20261129110000`):** the racy draft
version check is now an atomic conditional `UPDATE`; stale `running` research rows are reaped;
concurrent brief winners report `reused: true` instead of `fromFallback: true`; and the limits
in the table above are enforced durably by `content_work_claims` (research ≤2 global, briefs
≤2/persona and ≤3/org, images ≤2/org). The `relay_app` write grants are explicit in the
migrations. The research-race error is still a raw DB message on the POST route, but it is now
preceded by the global claim and returns 429 when the ceiling is reached.
