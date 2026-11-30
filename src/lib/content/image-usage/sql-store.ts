/**
 * PostgreSQL implementation of the image usage contract.
 *
 * `reserve` is ONE statement: it upserts the per-org/day counter with
 * `WHERE reserved_count < limit` and inserts the reservation row from that
 * counter's result. Concurrent calls serialise on the counter row, so the limit
 * cannot be oversold, and a duplicate idempotency key conflicts on a partial
 * unique index instead of holding two slots.
 */
import type { DbClient } from '@/lib/db/types'
import type {
  ImageAttemptRecord,
  ImageReservationOutcome,
  ImageUsageQuota,
  ImageUsageStore,
  ReserveImageInput,
} from './types'
import { todayUtc } from './types'
import { claimWork, imageWorkLimit, DEFAULT_WORK_LIMITS, type WorkClaim, type WorkLimits } from '@/lib/content/work-limits'

const RESERVE_SQL = `
with existing as (
  select id, idempotency_key
  from content_image_reservations
  where organization_id = ?
    and status in ('reserved', 'committed')
    and (
      (?::text is not null and idempotency_key = ?)
      or (?::text is null and idempotency_key is null and auth_user_id = ? and prompt_hash = ?)
    )
  limit 1
), claimed as (
  insert into content_image_daily_counters (organization_id, day, reserved_count)
  select ?, ?, 1
  where not exists (select 1 from existing)
  on conflict (organization_id, day) do update
    set reserved_count = content_image_daily_counters.reserved_count + 1
    where content_image_daily_counters.reserved_count < ?
      and not exists (select 1 from existing)
  returning reserved_count
), inserted as (
  insert into content_image_reservations
    (organization_id, auth_user_id, persona_id, draft_id, prompt_hash, idempotency_key, day, status)
  select ?, ?, ?, ?, ?, ?, ?, 'reserved'
  from claimed
  on conflict do nothing
  returning id, created_at
)
select
  case
    when exists (select 1 from existing) then 'duplicate'
    when not exists (select 1 from claimed) then 'exhausted'
    when not exists (select 1 from inserted) then 'duplicate'
    else 'reserved'
  end as outcome,
  (select id::text from inserted) as reservation_id,
  (select created_at::text from inserted) as created_at,
  (select reserved_count from claimed) as used,
  ?::int as limit,
  (select id::text from existing) as existing_id
`

const RELEASE_SQL = `
with rel as (
  update content_image_reservations
  set status = 'released', released_at = now()
  where id = ? and status = 'reserved'
  returning organization_id, day
), dec as (
  update content_image_daily_counters c
  set reserved_count = greatest(c.reserved_count - 1, 0)
  from rel
  where c.organization_id = rel.organization_id and c.day = rel.day
  returning c.reserved_count
)
select (select reserved_count from dec) as used
`

const COMMIT_SQL = `
update content_image_reservations
set status = 'committed'
where id = ? and status = 'reserved'
returning id
`

const RECORD_SQL = `
insert into content_image_generation_logs
  (organization_id, persona_id, draft_id, auth_user_id, provider, model, status, cost_usd, estimated, prompt_hash)
values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
returning id
`

const QUOTA_SQL = `
select reserved_count from content_image_daily_counters
where organization_id = ? and day = ?
`

interface ReserveRow {
  outcome: 'reserved' | 'duplicate' | 'exhausted'
  reservation_id: string | null
  created_at: string | null
  used: number | null
  limit: number | null
  existing_id: string | null
}

export class SqlImageUsageStore implements ImageUsageStore {
  /** Work claims held by reservation id, released on commit/release. */
  private readonly claims = new Map<string, WorkClaim>()

  constructor(
    private readonly client: DbClient,
    private readonly dailyLimit: number,
    private readonly workLimits: WorkLimits = DEFAULT_WORK_LIMITS,
  ) {}

  private raw<T>(sql: string, params: unknown[]): Promise<{ data: T[] | null; error: { message: string } | null }> {
    const fn = this.client.raw
    if (!fn) {
      return Promise.resolve({
        data: null,
        error: { message: 'Image usage accounting requires a SQL-capable database client' },
      })
    }
    // The driver returns rows in `data` even though `DbResult<T>` types it as T.
    return Promise.resolve(fn.call(this.client, sql, params)).then(
      (result) => ({ data: (result.data as unknown as T[]) ?? null, error: result.error }),
      (err: unknown) => ({ data: null, error: { message: err instanceof Error ? err.message : String(err) } }),
    )
  }

  async reserve(input: ReserveImageInput): Promise<ImageReservationOutcome> {
    const idempotencyKey = input.idempotencyKey ?? null
    const day = todayUtc()
    const limit = this.dailyLimit
    const { data, error } = await this.raw<ReserveRow>(RESERVE_SQL, [
      input.organizationId,
      idempotencyKey,
      idempotencyKey,
      idempotencyKey,
      input.authUserId,
      input.promptHash,
      input.organizationId,
      day,
      limit,
      input.organizationId,
      input.authUserId,
      input.personaId ?? null,
      input.draftId ?? null,
      input.promptHash,
      idempotencyKey,
      day,
      limit,
    ])
    if (error) throw new Error(`image reservation failed: ${error.message}`)
    const row = data?.[0]
    if (!row) throw new Error('image reservation returned no row')

    const used = Number(row.used ?? limit)
    if (row.outcome === 'reserved' && row.reservation_id) {
      // The reservation is the in-flight token: hold a concurrency claim for
      // exactly as long as the slot is held.
      const claim = await claimWork(
        this.client,
        [imageWorkLimit(this.workLimits, input.organizationId)],
        row.reservation_id,
      )
      if (!claim) {
        // At the in-flight ceiling. Refund the daily slot so a busy response is
        // not also a charge, and let the caller answer 429.
        await this.release(row.reservation_id)
        return { outcome: 'busy', used, limit }
      }
      this.claims.set(row.reservation_id, claim)
      return {
        outcome: 'reserved',
        used,
        limit,
        reservation: {
          id: row.reservation_id,
          organizationId: input.organizationId,
          authUserId: input.authUserId,
          personaId: input.personaId ?? null,
          draftId: input.draftId ?? null,
          promptHash: input.promptHash,
          idempotencyKey,
          day,
          status: 'reserved',
          createdAt: row.created_at ?? new Date().toISOString(),
        },
      }
    }
    if (row.outcome === 'duplicate') {
      return { outcome: 'duplicate', reservation: null, used, limit }
    }
    return { outcome: 'exhausted', used, limit }
  }

  async release(reservationId: string): Promise<void> {
    const { error } = await this.raw(RELEASE_SQL, [reservationId])
    if (error) throw new Error(`image reservation release failed: ${error.message}`)
    await this.releaseClaim(reservationId)
  }

  async commit(reservationId: string): Promise<void> {
    const { error } = await this.raw(COMMIT_SQL, [reservationId])
    if (error) throw new Error(`image reservation commit failed: ${error.message}`)
    await this.releaseClaim(reservationId)
  }

  private async releaseClaim(reservationId: string): Promise<void> {
    const claim = this.claims.get(reservationId)
    if (!claim) return
    this.claims.delete(reservationId)
    await claim.release()
  }

  async recordAttempt(record: ImageAttemptRecord): Promise<void> {
    const { error } = await this.raw(RECORD_SQL, [
      record.organizationId,
      record.personaId ?? null,
      record.draftId ?? null,
      record.authUserId,
      record.provider,
      record.model,
      record.status,
      record.costUsd,
      record.estimated,
      record.promptHash,
    ])
    if (error) throw new Error(`image attempt recording failed: ${error.message}`)
  }

  async getQuota(organizationId: string): Promise<ImageUsageQuota> {
    const { data, error } = await this.raw<{ reserved_count: number }>(QUOTA_SQL, [organizationId, todayUtc()])
    if (error) throw new Error(`image quota lookup failed: ${error.message}`)
    return { used: Number(data?.[0]?.reserved_count ?? 0), limit: this.dailyLimit }
  }
}
