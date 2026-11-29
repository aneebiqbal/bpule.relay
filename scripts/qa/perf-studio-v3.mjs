#!/usr/bin/env node
/**
 * Studio V3 performance harness (disposable staging database).
 *
 *   node scripts/qa/perf-studio-v3.mjs research  [--base URL] [--out FILE]
 *   node scripts/qa/perf-studio-v3.mjs ideas
 *   node scripts/qa/perf-studio-v3.mjs images
 *   node scripts/qa/perf-studio-v3.mjs autosave
 *   node scripts/qa/perf-studio-v3.mjs mixed [--seconds 60] [--server-pid PID]
 *   node scripts/qa/perf-studio-v3.mjs all
 *
 * Fixtures come from scripts/qa/perf-fixtures.mjs. Raw JSON is written to
 * --out (default docs/perf/studio-v3-raw.json). Nothing here mutates the app.
 */
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { execFileSync } from 'node:child_process'
import { config } from 'dotenv'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(dirname, '../..')
config({ path: path.join(root, '.env.test') })

const BASE = process.env.PERF_BASE ?? flagValue('--base') ?? 'http://127.0.0.1:3310'
const OUT = flagValue('--out') ?? path.join(root, 'docs/perf/studio-v3-raw.json')
const PASSWORD = 'scout-dev-password'
const ORG = 'e0e0e0e0-0000-4000-8000-0000000000aa'
const id = (n) => `e0e0e0e0-0000-4000-8000-${String(n).padStart(12, '0')}`
const PERSONAS = {
  hr: id(0x101),
  recruiting: id(0x102),
  marketing: id(0x103),
  'software-engineer': id(0x104),
}
const DRAFTS = Array.from({ length: 10 }, (_, i) => id(0x201 + i))

function flagValue(name) {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : null
}

// ── HTTP ────────────────────────────────────────────────────────────────────
async function login(email) {
  const res = await fetch(`${BASE}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email, password: PASSWORD }),
  })
  const cookies = res.headers.getSetCookie?.() ?? []
  const cookie = (cookies.length ? cookies : [res.headers.get('set-cookie')].filter(Boolean))
    .map((c) => c.split(';')[0])
    .join('; ')
  if (!cookie) throw new Error(`login failed for ${email}: ${res.status}`)
  return cookie
}

async function call(cookie, pathName, { method = 'GET', body, idempotencyKey } = {}) {
  const headers = { cookie }
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey
  const started = performance.now()
  try {
    const res = await fetch(`${BASE}${pathName}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await res.text()
    let json = null
    try { json = JSON.parse(text) } catch {}
    return { status: res.status, ms: Math.round(performance.now() - started), json, text }
  } catch (error) {
    return { status: 0, ms: Math.round(performance.now() - started), error: String(error) }
  }
}

const stats = (values) => {
  const s = [...values].sort((a, b) => a - b)
  const pick = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))]
  return { n: s.length, min: s[0], p50: pick(0.5), p95: pick(0.95), max: s[s.length - 1] }
}

function log(...a) { console.log(...a) }

// ── DB inspection (service role, read-only) ─────────────────────────────────
let dbClient = null
async function db() {
  if (!dbClient) {
    dbClient = new pg.Client({ connectionString: process.env.SERVICE_DATABASE_URL })
    await dbClient.connect()
  }
  return dbClient
}

async function q(sql, params = []) {
  const c = await db()
  const res = await c.query(sql, params)
  return res.rows
}

// ── Task 1: research wall-clock + stage progress ────────────────────────────
async function research() {
  const cookie = await login('perf-u1@example.com')
  const samples = []
  for (const profession of Object.keys(PERSONAS)) {
    for (let sample = 1; sample <= 2; sample += 1) {
      const term = { hr: 'hiring workplace', recruiting: 'sourcing hiring', marketing: 'marketing strategy', 'software-engineer': 'software engineering' }[profession]
      const query = `${term} v3perf${Date.now()}s${sample}`
      const started = Date.now()
      const timeline = []
      let postResult = null

      const poster = async () => {
        postResult = await call(cookie, '/api/content/research', {
          method: 'POST',
          body: { personaId: PERSONAS[profession], profession, query },
        })
      }
      const poller = async () => {
        // Poll the durable run row directly: stage transitions are persisted
        // after every source, so this observes progress without extra HTTP load.
        let lastSig = ''
        while (!postResult) {
          const rows = await q(
            `select status, stages, sources, findings, error, updated_at
             from content_research_runs where persona_id = $1 and query = $2
             order by created_at desc limit 1`,
            [PERSONAS[profession], query],
          ).catch(() => [])
          const run = rows[0]
          if (run) {
            const sig = JSON.stringify({ status: run.status, stages: run.stages, s: run.sources?.length, f: run.findings?.length })
            if (sig !== lastSig) {
              lastSig = sig
              timeline.push({ t: Date.now() - started, status: run.status, stages: run.stages, sources: run.sources?.length ?? 0, findings: run.findings?.length ?? 0 })
            }
          }
          await sleep(60)
        }
      }
      await Promise.all([poster(), poller()])

      const run = postResult.json?.run
      const stages = run?.stages ?? []
      // Stage durations from the poll timeline; fall back to final stages.
      const firstRunning = {}
      const firstDone = {}
      for (const snap of timeline) {
        for (const st of snap.stages ?? []) {
          if (st.status === 'running' && firstRunning[st.stage] === undefined) firstRunning[st.stage] = snap.t
          if (st.status === 'done' && firstDone[st.stage] === undefined) firstDone[st.stage] = snap.t
        }
      }
      samples.push({
        profession,
        sample,
        query,
        wallMs: postResult.ms,
        status: postResult.status,
        runStatus: run?.status,
        fromCache: postResult.json?.fromCache,
        sources: run?.sources?.length,
        findings: run?.findings?.length,
        error: run?.error ?? postResult.json?.error ?? postResult.error ?? null,
        stageDurationsMs: stages.map((st) => ({
          stage: st.stage,
          finalStatus: st.status,
          observedStartMs: firstRunning[st.stage] ?? null,
          observedDoneMs: firstDone[st.stage] ?? null,
        })),
        polls: timeline.length,
      })
      log(`research ${profession} #${sample}: ${postResult.ms}ms status=${run?.status} sources=${run?.sources?.length} findings=${run?.findings?.length} err=${samples.at(-1).error ?? 'none'}`)
    }
  }
  return { task: 'research', base: BASE, samples }
}

// ── Task 2: concurrent brief generation ─────────────────────────────────────
async function ideas() {
  const users = []
  for (let i = 1; i <= 5; i += 1) users.push(await login(`perf-u${i}@example.com`))
  const personaId = PERSONAS.recruiting
  const date = new Date().toISOString().slice(0, 10)

  const countBriefs = async () => {
    const rows = await q(
      `select generation_version v, status, generation_cost_usd cost from daily_content_briefs
       where persona_id = $1 and local_date = $2 order by generation_version`,
      [personaId, date],
    )
    return rows
  }
  const before = await countBriefs()

  const rounds = []
  for (const [round, n] of [['A', 1], ['A', 3], ['A', 5], ['B', 1], ['B', 3], ['B', 5]]) {
    const results = await Promise.all(
      Array.from({ length: n }, (_, i) =>
        call(users[i % users.length], '/api/content/intelligence/v2/daily-brief', {
          method: 'POST',
          body: { personaId, platform: 'linkedin' },
        }).then((r) => ({
          status: r.status,
          ms: r.ms,
          error: r.json?.error ?? r.error ?? null,
          message: r.json?.message ?? null,
          fromFallback: Boolean(r.json?.fromFallback),
          ideaCount: r.json?.ideas?.length ?? null,
          cost: r.json?.cost ?? null,
          research: r.json?.research ?? null,
        })),
      ),
    )
    const briefs = await countBriefs()
    const researchRuns = await q(
      `select status, error from content_research_runs
       where persona_id = $1 order by created_at desc limit 8`,
      [personaId],
    )
    rounds.push({
      round, n,
      latenciesMs: results.map((r) => r.ms),
      latency: stats(results.map((r) => r.ms)),
      statuses: results.map((r) => r.status),
      failures: results.filter((r) => r.status >= 400 || r.error),
      results,
      briefVersionsAfter: briefs.map((b) => ({ v: Number(b.v), status: b.status, cost: b.cost })),
      recentResearchRuns: researchRuns,
    })
    log(`ideas round ${round} n=${n}: ${JSON.stringify(stats(results.map((r) => r.ms)))} statuses=${results.map((r) => r.status).join(',')} briefs=${briefs.length}`)
    await sleep(1000)
  }

  const after = await countBriefs()
  const duplicateErrors = await q(
    `select count(*)::int n from content_research_runs
     where persona_id = $1 and error ilike '%duplicate key%'`,
    [personaId],
  )
  return {
    task: 'ideas',
    base: BASE,
    personaId,
    localDate: date,
    briefVersionsBefore: before.map((b) => Number(b.v)),
    briefVersionsAfter: after.map((b) => Number(b.v)),
    researchDuplicateKeyRows: duplicateErrors[0].n,
    rounds,
  }
}

// ── Task 2b: cold-research concurrency (one-in-flight research index) ───────
async function ideasCold() {
  const users = []
  for (let i = 1; i <= 5; i += 1) users.push(await login(`perf-u${i}@example.com`))
  const personaId = PERSONAS.marketing
  // Force every concurrent request down the "no previous run" path so they
  // must race to insert the single `running` row.
  await q(`delete from content_research_runs where persona_id = $1`, [personaId])
  await sleep(300)

  const results = await Promise.all(
    Array.from({ length: 5 }, (_, i) =>
      call(users[i], '/api/content/intelligence/v2/daily-brief', {
        method: 'POST',
        body: { personaId, platform: 'linkedin' },
      }).then((r) => ({
        status: r.status,
        ms: r.ms,
        error: r.json?.error ?? r.error ?? null,
        message: r.json?.message ?? null,
        fromFallback: Boolean(r.json?.fromFallback),
        ideaCount: r.json?.ideas?.length ?? null,
        research: r.json?.research ?? null,
      })),
    ),
  )
  const runs = await q(
    `select status, error from content_research_runs where persona_id = $1 order by created_at`,
    [personaId],
  )
  return {
    task: 'ideas-cold',
    base: BASE,
    personaId,
    latency: stats(results.map((r) => r.ms)),
    statuses: results.map((r) => r.status),
    results,
    researchRuns: runs,
    duplicateKeyRuns: runs.filter((r) => /duplicate key/i.test(r.error ?? '')).length,
  }
}

// ── Task 2c: one-in-flight research index under concurrent POSTs ────────────
async function researchRace() {
  const cookie = await login('perf-u1@example.com')
  const personaId = PERSONAS['software-engineer']
  await q(`delete from content_research_runs where persona_id = $1`, [personaId])
  await sleep(300)
  const query = `concurrent research race ${Date.now()}`
  const started = Date.now()
  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      call(cookie, '/api/content/research', {
        method: 'POST',
        body: { personaId, profession: 'software-engineer', query },
      }).then((r) => ({
        status: r.status,
        ms: r.ms,
        error: r.json?.error ?? r.error ?? null,
        runStatus: r.json?.run?.status ?? null,
        runId: r.json?.run?.id ?? null,
        sources: r.json?.run?.sources?.length ?? null,
      })),
    ),
  )
  const runs = await q(
    `select id, status, error from content_research_runs where persona_id = $1 and query = $2`,
    [personaId, query],
  )
  return {
    task: 'research-race',
    base: BASE,
    personaId,
    query,
    wallMs: Date.now() - started,
    results,
    persistedRuns: runs,
    duplicateKeyRejections: runs.filter((r) => /duplicate key/i.test(r.error ?? '')).length,
  }
}

// ── Task 3: image generation ────────────────────────────────────────────────
async function images() {
  const cookie = await login('perf-u1@example.com')
  const promptFor = (i) => `A quiet editorial photograph of a single paper notebook on a wooden desk, soft window light, muted warm tones, no text, no people, no logos. perf-${Date.now()}-${i}`

  const one = await call(cookie, '/api/content/intelligence/v2/daily-brief/image', {
    method: 'POST',
    body: { prompt: promptFor(0) },
  })
  await sleep(500)
  const three = await Promise.all(
    [1, 2, 3].map((i) =>
      call(cookie, '/api/content/intelligence/v2/daily-brief/image', {
        method: 'POST',
        body: { prompt: promptFor(i) },
      }),
    ),
  )

  const day = new Date().toISOString().slice(0, 10)
  const logs = await q(
    `select status, model, cost_usd, estimated from content_image_generation_logs
     where organization_id = $1 and created_at > now() - interval '1 day'
     order by created_at`,
    [ORG],
  )
  const counter = await q(
    `select reserved_count from content_image_daily_counters where organization_id = $1 and day = $2`,
    [ORG, day],
  )
  const reservations = await q(
    `select status, count(*)::int n from content_image_reservations
     where organization_id = $1 and day = $2 group by status`,
    [ORG, day],
  )

  // Idempotency: same key twice must not charge twice.
  const idem = `perf-idem-${Date.now()}`
  const dup1 = await call(cookie, '/api/content/intelligence/v2/daily-brief/image', {
    method: 'POST', body: { prompt: promptFor(9) }, idempotencyKey: idem,
  })
  const dup2 = await call(cookie, '/api/content/intelligence/v2/daily-brief/image', {
    method: 'POST', body: { prompt: promptFor(9) }, idempotencyKey: idem,
  })
  const counterAfterIdem = await q(
    `select reserved_count from content_image_daily_counters where organization_id = $1 and day = $2`,
    [ORG, day],
  )

  const fmt = (r) => ({ status: r.status, ms: r.ms, error: r.json?.error ?? r.error ?? null, used: r.json?.used ?? null, limit: r.json?.limit ?? null, urlBytes: r.json?.url?.length ?? null })
  return {
    task: 'images',
    base: BASE,
    single: fmt(one),
    concurrent3: three.map(fmt),
    concurrent3Latency: stats(three.map((r) => r.ms)),
    ledger: logs,
    counter: counter[0]?.reserved_count ?? null,
    reservations,
    idempotency: { first: fmt(dup1), second: fmt(dup2), counterAfter: counterAfterIdem[0]?.reserved_count ?? null },
  }
}

// ── Task 4: draft autosave ───────────────────────────────────────────────────
async function autosave() {
  const cookie = await login('perf-u1@example.com')

  // Serial baseline on one draft.
  const serial = []
  for (let i = 1; i <= 20; i += 1) {
    const r = await call(cookie, `/api/content/drafts/${DRAFTS[0]}`, {
      method: 'PATCH',
      body: { caption: `serial save ${i} ${Date.now()}` },
    })
    serial.push({ status: r.status, ms: r.ms })
  }

  // Ten writers, different drafts, ten synchronized rounds.
  const concurrent = []
  for (let round = 1; round <= 10; round += 1) {
    const batch = await Promise.all(
      DRAFTS.map((draftId, i) =>
        call(cookie, `/api/content/drafts/${draftId}`, {
          method: 'PATCH',
          body: { caption: `concurrent r${round} d${i} ${Date.now()}` },
        }).then((r) => ({ draftIndex: i, status: r.status, ms: r.ms })),
      ),
    )
    concurrent.push(...batch)
  }

  // One contested draft: 10 truly simultaneous writes to the SAME row.
  const sameDraft = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      call(cookie, `/api/content/drafts/${DRAFTS[0]}`, {
        method: 'PATCH',
        body: { caption: `contended ${i} ${Date.now()}` },
      }).then((r) => ({ status: r.status, ms: r.ms, error: r.json?.error ?? r.error ?? null })),
    ),
  )

  // Optimistic concurrency: same draft, same expectedUpdatedAt, ten writers.
  const conflicted = []
  for (let round = 1; round <= 3; round += 1) {
    const current = await call(cookie, `/api/content/drafts/${DRAFTS[0]}`)
    const expectedUpdatedAt = current.json?.draft?.updated_at ?? current.json?.draft?.updatedAt
    const batch = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        call(cookie, `/api/content/drafts/${DRAFTS[0]}`, {
          method: 'PATCH',
          body: { caption: `conflict r${round} w${i} ${Date.now()}`, expectedUpdatedAt },
        }).then((r) => ({ status: r.status, ms: r.ms, error: r.json?.error ?? r.error ?? null })),
      ),
    )
    conflicted.push({ round, expectedUpdatedAt, statuses: batch.map((b) => b.status), latency: stats(batch.map((b) => b.ms)), errors: batch.map((b) => b.error) })
  }

  return {
    task: 'autosave',
    base: BASE,
    serial: { latency: stats(serial.map((r) => r.ms)), statuses: serial.map((r) => r.status), raw: serial },
    concurrent10DifferentDrafts: { latency: stats(concurrent.map((r) => r.ms)), statuses: concurrent.map((r) => r.status) },
    sameDraftContended: { latency: stats(sameDraft.map((r) => r.ms)), statuses: sameDraft.map((r) => r.status), errors: sameDraft.map((r) => r.error) },
    sameDraftOptimisticConcurrency: conflicted,
  }
}

// ── Task 5: 5-user mixed workload ───────────────────────────────────────────
async function mixed() {
  const seconds = Number(flagValue('--seconds') ?? 60)
  const serverPid = Number(flagValue('--server-pid') ?? 0)
  const cookies = []
  for (let i = 1; i <= 5; i += 1) cookies.push(await login(`perf-u${i}@example.com`))

  const procTree = serverPid ? childPids(serverPid) : []
  const targetPids = procTree.length ? procTree : []

  const samples = []
  const perUser = cookies.map(() => ({ calls: 0, ok: 0, errors: [], statuses: {}, maxMs: 0, totalMs: 0 }))
  const deadline = Date.now() + seconds * 1000
  let stop = false

  const sampler = async () => {
    while (!stop) {
      const ps = targetPids.length
        ? execFileSync('ps', ['-o', '%cpu=,rss=', '-p', targetPids.join(',')]).toString().trim().split('\n').map((line) => {
            const [cpu, rss] = line.trim().split(/\s+/).map(Number)
            return { cpu, rssKb: rss }
          })
        : []
      const conn = await q(`select count(*)::int n from pg_stat_activity where usename = 'relay_app'`)
      const waiting = await q(`select count(*)::int n from pg_stat_activity where usename = 'relay_app' and state <> 'idle' and wait_event_type is not null and wait_event_type not in ('ClientRead', 'ClientWrite')`)
      let ourConnections = null
      if (targetPids.length) {
        try {
          const listing = execFileSync('lsof', ['-nP', '-a', '-i', 'TCP', '-p', targetPids.join(',')]).toString()
          const ports = [...listing.matchAll(/:(\d+)->[^:]+:5439/g)].map((m) => Number(m[1]))
          if (ports.length) {
            const ours = await q(`select count(*)::int n from pg_stat_activity where usename = 'relay_app' and client_port = any($1::int[])`, [ports])
            ourConnections = ours[0].n
          }
        } catch {
          // lsof unavailable for a transient child; leave our-connections unknown.
        }
      }
      samples.push({
        t: Date.now(),
        nextCpuPct: ps.reduce((a, b) => a + b.cpu, 0),
        nextRssMb: Math.round(ps.reduce((a, b) => a + b.rssKb, 0) / 1024),
        nextProcs: ps.length,
        pgRelayAppConnections: conn[0].n,
        pgOurServerConnections: ourConnections,
        pgWaiting: waiting[0].n,
      })
      await sleep(2000)
    }
  }

  const worker = async (idx) => {
    const cookie = cookies[idx]
    let i = 0
    while (Date.now() < deadline) {
      const draftId = DRAFTS[(idx + i) % DRAFTS.length]
      const personaId = Object.values(PERSONAS)[idx % 4]
      const ops = [
        ['GET', '/api/me/status'],
        ['GET', `/api/content/drafts/${draftId}`],
        ['PATCH', `/api/content/drafts/${draftId}`, { caption: `mixed u${idx} i${i} ${Date.now()}` }],
        ['GET', `/api/content/research?personaId=${personaId}`],
        ['GET', `/api/content/intelligence/v2/daily-brief?personaId=${personaId}&platform=linkedin`],
      ]
      for (const [method, p, body] of ops) {
        if (Date.now() >= deadline) break
        const r = await call(cookie, p, { method, body })
        const u = perUser[idx]
        u.calls += 1
        u.totalMs += r.ms
        u.maxMs = Math.max(u.maxMs, r.ms)
        u.statuses[r.status] = (u.statuses[r.status] ?? 0) + 1
        if (r.status >= 500 || r.status === 0) u.errors.push({ method, p, status: r.status, ms: r.ms, error: r.json?.error ?? r.error ?? null })
        if (r.status < 400) u.ok += 1
      }
      i += 1
    }
  }

  const samplerPromise = sampler()
  await Promise.all(cookies.map((_, idx) => worker(idx)))
  stop = true
  await samplerPromise

  const allLatencies = []
  // Re-run a tiny probe to get latency distribution under residual load is not
  // needed; per-call latencies are aggregated above.
  return {
    task: 'mixed',
    base: BASE,
    seconds,
    serverPid,
    monitoredPids: targetPids,
    perUser,
    samples,
    totals: {
      calls: perUser.reduce((a, u) => a + u.calls, 0),
      ok: perUser.reduce((a, u) => a + u.ok, 0),
      errors: perUser.reduce((a, u) => a + u.errors.length, 0),
      peakNextRssMb: Math.max(...samples.map((s) => s.nextRssMb)),
      peakNextCpuPct: Math.max(...samples.map((s) => s.nextCpuPct)),
      peakPgConnections: Math.max(...samples.map((s) => s.pgRelayAppConnections)),
      peakOurServerConnections: Math.max(...samples.map((s) => s.pgOurServerConnections ?? 0)),
      peakPgWaiting: Math.max(...samples.map((s) => s.pgWaiting)),
    },
  }
}

function childPids(rootPid) {
  const out = execFileSync('ps', ['-axo', 'pid=,ppid=']).toString().trim().split('\n')
  const byParent = new Map()
  for (const line of out) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number)
    if (!byParent.has(ppid)) byParent.set(ppid, [])
    byParent.get(ppid).push(pid)
  }
  const result = []
  const walk = (pid) => {
    result.push(pid)
    for (const child of byParent.get(pid) ?? []) walk(child)
  }
  walk(rootPid)
  return result
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)) }

// ── main ────────────────────────────────────────────────────────────────────
const task = process.argv[2] ?? 'all'
const results = {}
const only = task === 'all' ? ['research', 'ideas', 'images', 'autosave'] : [task]
const runners = { research, ideas, ideasCold, researchRace, images, autosave }

for (const name of only) {
  if (name === 'mixed') continue
  results[name] = await runners[name]()
}

if (task === 'mixed' || task === 'all') {
  results.mixed = await mixed()
}

fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), base: BASE, results }, null, 1))
log(`\nwrote ${OUT}`)
await dbClient?.end()
process.exit(0)

