#!/usr/bin/env node
/**
 * V14.2 Upwork acquisition measurement.
 *
 * Read-only. Consumes the authorized production extracts plus the real-derived
 * golden dataset, and prints:
 *   1. population/qualification/fit/outcome coverage for the 97 jobs + 16 apps,
 *   2. the observed provider-failure mix,
 *   3. a bounded deterministic extraction sample comparing the V14.1 fallback
 *      (`buildDeterministicJob`) against the repaired facts authority
 *      (`readUpworkJobFacts`).
 *
 * The extracts carry no job bodies, so the sample uses the ten real-derived
 * Upwork pastes in scripts/lib/benchmark/golden-dataset.json. It is directional,
 * not a sustained-reliability claim.
 *
 *   npx tsx scripts/qa/v142-upwork-measure.ts
 */
import { readFileSync } from 'node:fs'
import { buildDeterministicJob } from '@/lib/upwork-v2'
import { readUpworkJobFacts } from '@/lib/upwork/facts'

interface JobRow {
  id: string
  title: string
  status: string
  verdict: string | null
  score: number | null
  canonical_score: number | null
  budget_min: number | null
  hourly_min: number | null
  required_skills: string[]
  desc_len: number
  created: string
}

interface AppRow {
  id: string
  job_id: string
  fit_score: number | null
  fit_reason: string
  risks: string[]
  proposal_len: number
  status: string
  first_reply_at: string | null
  interview_at: string | null
  won_at: string | null
  submitted_at: string | null
  connects_spent: number | null
}

function rows(path: string): Record<string, unknown>[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim().startsWith('{'))
    .map((line) => JSON.parse(line) as Record<string, unknown>)
}

function pct(n: number, total: number): string {
  return total === 0 ? '0%' : `${Math.round((n / total) * 100)}%`
}

const JOBS = '/tmp/v141-snapshot3/upwork_jobs.jsonl'
const APPS = '/tmp/v141-snapshot3/upwork_applications.jsonl'
const FAILURES = '/tmp/v141-snapshot/upwork_extraction_failures.json'
const GOLDEN = 'scripts/lib/benchmark/golden-dataset.json'

function main() {
  const jobs = rows(JOBS) as unknown as JobRow[]
  const apps = rows(APPS) as unknown as AppRow[]
  const failures = JSON.parse(readFileSync(FAILURES, 'utf8')) as Array<{ error: string; at: string }>

  const withRate = jobs.filter((j) => j.budget_min != null || j.hourly_min != null)
  const scored = jobs.filter((j) => j.canonical_score != null)
  const appliedJobs = jobs.filter((j) => j.status === 'APPLIED')
  const applyVerdict = jobs.filter((j) => j.verdict === 'apply' || j.verdict === 'apply_if_connects')

  console.log('=== V14.2 Upwork acquisition measurement ===\n')
  console.log(`jobs=${jobs.length} applications=${apps.length}`)
  console.log(`job status: ${JSON.stringify(count(jobs.map((j) => j.status)))}`)
  console.log(`job verdict: ${JSON.stringify(count(jobs.map((j) => j.verdict)))}`)
  console.log(`rate/budget present: ${withRate.length}/${jobs.length} (${pct(withRate.length, jobs.length)})`)
  console.log(`canonical qualification present: ${scored.length}/${jobs.length} (${pct(scored.length, jobs.length)})`)
  const canonical = jobs.map((j) => j.canonical_score).filter((n): n is number => n != null)
  console.log(`canonical score: min=${Math.min(...canonical)} median=${median(canonical)} max=${Math.max(...canonical)}`)
  console.log(`score bands: ${JSON.stringify(count(jobs.map((j) => band(j.canonical_score))))}`)
  console.log(`apply/apply-if-connects: ${applyVerdict.length}/${jobs.length} (${pct(applyVerdict.length, jobs.length)})`)
  console.log(`applied jobs: ${appliedJobs.length}; applications: ${apps.length}; one per applied job: ${appliedJobs.every((j) => apps.some((a) => a.job_id === j.id))}`)

  const fitted = apps.filter((a) => a.fit_score != null)
  const outcomes = apps.filter((a) => a.first_reply_at || a.interview_at || a.won_at)
  console.log(`fit-score coverage: ${fitted.length}/${apps.length} (${pct(fitted.length, apps.length)})`)
  console.log(`outcome tracking (reply/interview/won): ${outcomes.length}/${apps.length} (${pct(outcomes.length, apps.length)})`)
  console.log(`proposal length chars: min=${Math.min(...apps.map((a) => a.proposal_len))} median=${median(apps.map((a) => a.proposal_len))} max=${Math.max(...apps.map((a) => a.proposal_len))}`)
  console.log(`connects spent total: ${apps.reduce((sum, a) => sum + (a.connects_spent ?? 0), 0)}`)

  const failureMix = count(failures.map((f) => classify(f.error)))
  console.log(`provider failure events: ${failures.length} ${JSON.stringify(failureMix)}`)
  console.log(`failure window: ${failures[0]?.at.slice(0, 16)} … ${failures[failures.length - 1]?.at.slice(0, 16)}`)

  // Bounded representative extraction sample.
  const golden = JSON.parse(readFileSync(GOLDEN, 'utf8')) as { cases: Array<{ id: string; type: string; raw_input: string; known_outcome?: string }> }
  const upworkCases = golden.cases.filter((c) => c.type === 'upwork_job')
  const sampleIds = ['won-005', 'won-015', 'strong-002', 'bad-002', 'remote-worldwide-002', 'won-018']
  const sample = sampleIds.map((id) => upworkCases.find((c) => c.id === id)).filter((c): c is NonNullable<typeof c> => Boolean(c))

  console.log(`\n--- extraction sample: ${sample.length} real-derived texts ---`)
  let beforeHits = 0
  let afterHits = 0
  let fieldChecks = 0
  for (const c of sample) {
    const before = buildDeterministicJob(c.raw_input)
    const after = readUpworkJobFacts(c.raw_input)
    const checks: Array<[string, boolean, boolean]> = [
      ['title', Boolean(before.title && before.title !== 'Unknown Job'), Boolean(after.title)],
      ['rate', (before.budgetType != null) || (before.hourlyRateMin != null), after.rate.type !== 'unknown'],
      ['proposals', before.proposalCount != null, after.proposals.count != null],
      ['connects', before.connectsCost != null, after.connects != null],
      ['skills', before.skills.length > 0, after.skills.length > 0],
      ['questions', before.screeningQuestions.length > 0, after.screeningQuestions.length > 0],
    ]
    const b = checks.filter(([, x]) => x).length
    const a = checks.filter(([, , x]) => x).length
    beforeHits += b
    afterHits += a
    fieldChecks += checks.length
    console.log(`${c.id}: fallback ${b}/${checks.length} fields · facts ${a}/${checks.length} fields · completeness ${after.completeness.score}% · ${after.language}`)
  }
  console.log(`aggregate field recovery: fallback ${beforeHits}/${fieldChecks} (${pct(beforeHits, fieldChecks)}) · facts ${afterHits}/${fieldChecks} (${pct(afterHits, fieldChecks)})`)
  console.log('\nSample is directional only: bodies are not in the authorized extract, so this is not a sustained-reliability claim.')
}

function band(score: number | null): string {
  if (score == null) return 'unscored'
  if (score >= 75) return 'STRONG'
  if (score >= 55) return 'WORTH_PURSUING'
  if (score >= 35) return 'MAYBE'
  if (score >= 15) return 'LOW'
  return 'SKIP'
}

function classify(error: string): string {
  if (error.includes('aborted')) return 'abort'
  if (error.includes('rate limited')) return 'rate_limit'
  if (error.includes('json_validate_failed')) return 'json_validate_failed'
  return 'other'
}

function count(values: Array<string | null>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const value of values) {
    const key = value ?? 'null'
    out[key] = (out[key] ?? 0) + 1
  }
  return out
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

main()
