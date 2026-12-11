#!/usr/bin/env node
/**
 * Retrospective fit-evidence backfill for Upwork applications.
 *
 * The 16 production applications predate the apply route persisting
 * fit_score/fit_reason/risks/profile_match, so those columns are null/empty.
 * This recomputes the same deterministic evidence the apply route now writes
 * and labels every row it touches `fit_evidence_retrospective = true`, so a
 * historical row is never mistaken for evidence computed at submission.
 *
 * Dry-run by default; --apply writes. Deterministic and idempotent: only rows
 * with a null fit_score are selected, and a written row is labelled so a rerun
 * skips it. `--verify` is read-only and exits non-zero while any application
 * still lacks fit evidence.
 *
 *   npx tsx scripts/upwork-backfill-application-fit.ts
 *   npx tsx scripts/upwork-backfill-application-fit.ts --apply
 *   npx tsx scripts/upwork-backfill-application-fit.ts --verify
 *   npx tsx scripts/upwork-backfill-application-fit.ts --rollback
 *
 * `--rollback` clears the retrospective evidence this script wrote (only rows
 * labelled `fit_evidence_retrospective = true`), returning them to the null
 * state the backfill found. It never touches a fresh application.
 */
import { createServiceSupabase } from '@/lib/supabase/service'
import { mapUpworkJob } from '@/lib/store/supabase-store'
import { loadSenderProfiles } from '@/lib/relay/routing-context'
import { matchUpworkJob, type UpworkJobMatchItem } from '@/lib/upwork/match'
import { buildApplicationFitEvidence } from '@/lib/upwork/application-fit'

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

const apply = process.argv.includes('--apply')
const verify = process.argv.includes('--verify')
const rollback = process.argv.includes('--rollback')
const onlyJobId = arg('job')

async function main() {
  const client = createServiceSupabase()

  if (verify) {
    const { data, error } = await client
      .from('upwork_applications')
      .select('id, job_id, fit_score, fit_evidence_retrospective')
      .limit(1000)
    if (error) throw error
    const apps = (data ?? []) as Array<Record<string, unknown>>
    const missing = apps.filter((row) => row.fit_score == null)
    const retrospective = apps.filter((row) => row.fit_evidence_retrospective === true)
    console.log(`applications=${apps.length} missing_fit_score=${missing.length} retrospective=${retrospective.length}`)
    if (missing.length > 0) {
      console.error(`verify failed: ${missing.length} application(s) still lack fit evidence`)
      process.exit(1)
    }
    console.log('verify ok: every application carries fit evidence')
    return
  }

  if (rollback) {
    const { data: labelled, error: selectError } = await client
      .from('upwork_applications')
      .select('id')
      .eq('fit_evidence_retrospective', true)
      .limit(500)
    if (selectError) throw selectError
    const ids = ((labelled ?? []) as Array<{ id: string }>).map((row) => row.id)
    if (ids.length === 0) {
      console.log('rollback: no retrospective rows to clear')
      return
    }
    const { error: updateError } = await client
      .from('upwork_applications')
      .update({
        fit_score: null,
        fit_reason: '',
        risks: null,
        profile_match: null,
        fit_evidence_retrospective: null,
      })
      .in('id', ids)
    if (updateError) throw updateError
    console.log(`rollback: cleared retrospective evidence on ${ids.length} application(s)`)
    return
  }

  let query = client
    .from('upwork_applications')
    .select('id, job_id, rep_id, person_profile_id, fit_score, fit_evidence_retrospective')
    .is('fit_score', null)
    .limit(500)
  if (onlyJobId) query = query.eq('job_id', onlyJobId)
  const { data: apps, error } = await query
  if (error) throw error

  let written = 0
  let skipped = 0
  for (const app of (apps ?? []) as Array<Record<string, unknown>>) {
    const jobRow = await client.from('upwork_jobs').select('*').eq('id', app.job_id).maybeSingle()
    if (!jobRow.data) {
      skipped += 1
      console.log(`skip ${app.id}: job ${app.job_id} not found`)
      continue
    }
    const job = mapUpworkJob(jobRow.data as never)

    let senderMatch: UpworkJobMatchItem | null = null
    try {
      if (app.rep_id) {
        const eligible = new Set<string>(
          typeof app.person_profile_id === 'string' ? [app.person_profile_id] : [],
        )
        const senders = await loadSenderProfiles(
          client,
          job.organizationId,
          String(app.rep_id),
          eligible.size ? eligible : null,
        )
        senderMatch = matchUpworkJob(job, senders, eligible.size ? eligible : null, job.revenueIdentityId ?? null)
          .matches.find((m) => m.profileId === app.person_profile_id) ?? null
      }
    } catch (matchErr) {
      // Evidence degrades to no profile match; the application is still repaired.
      console.warn(`warn ${app.id}: profile match unavailable:`, matchErr instanceof Error ? matchErr.message : matchErr)
    }

    const evidence = buildApplicationFitEvidence(job, senderMatch)
    console.log(
      `${apply ? 'write' : 'would write'} ${app.id} job=${app.job_id} fit=${evidence.fitScore} ` +
      `match=${evidence.profileMatch?.matchScore ?? 'none'} reason=${evidence.fitReason ?? 'none'}`,
    )
    if (!apply) continue

    const { error: updateError } = await client
      .from('upwork_applications')
      .update({
        fit_score: evidence.fitScore,
        fit_reason: evidence.fitReason ?? '',
        risks: evidence.risks,
        profile_match: evidence.profileMatch,
        fit_evidence_retrospective: true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', app.id)
    if (updateError) {
      skipped += 1
      console.error(`failed ${app.id}:`, updateError.message)
    } else {
      written += 1
    }
  }

  console.log(`${apply ? 'written' : 'would write'}: ${written}, skipped: ${skipped}`)
  if (!apply) console.log('Dry run. Re-run with --apply to write.')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
