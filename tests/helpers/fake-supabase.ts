type Row = Record<string, any>

type FilterOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'is' | 'in'

interface Filter {
  field: string
  op: FilterOp
  value: any
}

interface OrFilter {
  field: string
  op: 'eq' | 'is' | 'in'
  value: any
}

type FailOp = 'insert' | 'update' | 'delete' | 'upsert'

interface FakeState {
  tables: Record<string, Row[]>
  idCounter: number
  rpcCalls: Array<{ fn: string; args: Record<string, unknown> | null }>
  /** Test-only failure injection: throw when this table/op is attempted. */
  failOn?: { table: string; op: FailOp }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function toArray<T>(value: T | T[]): T[] {
  return Array.isArray(value) ? value : [value]
}

function parseColumns(columns: string | undefined): string[] | null {
  if (!columns || columns.trim() === '*') return null
  return columns.split(',').map((c) => c.trim()).filter(Boolean)
}

function applyProjection(rows: Row[], columns: string | undefined): Row[] {
  const fields = parseColumns(columns)
  if (!fields) return rows.map((row) => ({ ...row }))
  return rows.map((row) => {
    const out: Row = {}
    for (const field of fields) out[field] = row[field]
    return out
  })
}

function computeGeneratedColumns(table: string, row: Row): Row {
  const next = { ...row }
  if (table === 'contact_points') {
    next.value_key = String(next.value ?? '').trim().toLowerCase()
  }
  if (table === 'email_suppressions') {
    next.email_key = String(next.email ?? '').trim().toLowerCase()
  }
  return next
}

/** Split a PostgREST `or` list on top-level commas, keeping `in.(a,b)` intact. */
function splitTopLevel(expression: string, sep = ','): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < expression.length; i++) {
    const ch = expression[i]
    if (ch === '(') depth++
    else if (ch === ')') depth--
    else if (ch === sep && depth === 0) {
      out.push(expression.slice(start, i))
      start = i + 1
    }
  }
  out.push(expression.slice(start))
  return out.map((s) => s.trim()).filter(Boolean)
}

function parseOrFilters(expression: string): OrFilter[] {
  return splitTopLevel(expression)
    .map((part) => {
      const match = /^([^\.]+)\.(eq|is|in)\.(.+)$/.exec(part)
      if (!match) return null
      const [, field, op, raw] = match
      if (op === 'in') {
        return { field, op, value: raw.replace(/^\(|\)$/g, '').split(',').filter(Boolean) }
      }
      return { field, op, value: raw }
    })
    .filter((v): v is OrFilter => v !== null)
}

class FakeQueryBuilder implements PromiseLike<{ data: any; error: Error | null; count?: number | null }> {
  private action: 'select' | 'insert' | 'update' | 'upsert' | 'delete' | null = null
  private selectColumns: string | undefined = '*'
  private selectOptions: Record<string, any> = {}
  private payloadRows: Row[] = []
  private updatePatch: Row = {}
  private upsertOnConflict: string | null = null
  private upsertIgnoreDuplicates = false
  private filters: Filter[] = []
  private orFilters: OrFilter[] = []
  private orderBy: Array<{ field: string; ascending: boolean }> = []
  private rowLimit: number | null = null
  private offsetValue: number | null = null
  private returning = false

  constructor(private readonly state: FakeState, private readonly table: string) {}

  select(columns = '*', options: Record<string, any> = {}) {
    this.selectColumns = columns
    this.selectOptions = options
    this.returning = true
    if (!this.action) this.action = 'select'
    return this
  }

  insert(rows: Row | Row[]) {
    this.action = 'insert'
    this.payloadRows = toArray(rows)
    return this
  }

  update(patch: Row) {
    this.action = 'update'
    this.updatePatch = patch
    return this
  }

  upsert(rows: Row | Row[], options?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.action = 'upsert'
    this.payloadRows = toArray(rows)
    this.upsertOnConflict = options?.onConflict ?? null
    this.upsertIgnoreDuplicates = options?.ignoreDuplicates ?? false
    return this
  }

  delete() {
    this.action = 'delete'
    return this
  }

  eq(field: string, value: any) {
    this.filters.push({ field, op: 'eq', value })
    return this
  }

  neq(field: string, value: any) {
    this.filters.push({ field, op: 'neq', value })
    return this
  }

  /** PostgREST `is` — used for `sent_at is null` style filters. */
  is(field: string, value: 'null' | 'not null' | boolean) {
    this.filters.push({ field, op: 'is', value })
    return this
  }

  not(field: string, op: 'is' | 'eq' | 'neq', value: any) {
    // `not(col, is, null)` is the form the store uses to find rows where a
    // column IS NOT NULL.
    if (op === 'is' && value === null) {
      this.filters.push({ field, op: 'is', value: 'not null' })
    } else {
      this.filters.push({ field, op: 'neq', value })
    }
    return this
  }

  gt(field: string, value: any) {
    this.filters.push({ field, op: 'gt', value })
    return this
  }

  gte(field: string, value: any) {
    this.filters.push({ field, op: 'gte', value })
    return this
  }

  in(field: string, values: any[]) {
    this.filters.push({ field, op: 'in', value: values })
    return this
  }

  lt(field: string, value: any) {
    this.filters.push({ field, op: 'lt', value })
    return this
  }

  lte(field: string, value: any) {
    this.filters.push({ field, op: 'lte', value })
    return this
  }

  or(expression: string) {
    this.orFilters = parseOrFilters(expression)
    return this
  }

  order(field: string, opts?: { ascending?: boolean }) {
    this.orderBy.push({ field, ascending: opts?.ascending !== false })
    return this
  }

  limit(value: number) {
    this.rowLimit = value
    return this
  }

  range(from: number, to: number) {
    this.offsetValue = from
    this.rowLimit = to - from + 1
    return this
  }

  async maybeSingle() {
    const result = await this.execute()
    if (result.error) return { data: null, error: result.error }
    const rows = Array.isArray(result.data) ? result.data : []
    return { data: rows[0] ?? null, error: null }
  }

  async single() {
    const result = await this.execute()
    if (result.error) return { data: null, error: result.error }
    const rows = Array.isArray(result.data) ? result.data : []
    if (rows.length !== 1) {
      return { data: null, error: new Error(`Expected single row, got ${rows.length}`) }
    }
    return { data: rows[0], error: null }
  }

  then<TResult1 = { data: any; error: Error | null; count?: number | null }, TResult2 = never>(
    onfulfilled?: ((value: { data: any; error: Error | null; count?: number | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected)
  }

  private getTable(): Row[] {
    if (!this.state.tables[this.table]) this.state.tables[this.table] = []
    return this.state.tables[this.table]
  }

  private rowMatches(row: Row): boolean {
    const base = this.filters.every((f) => {
      const value = row[f.field]
      if (f.op === 'eq') return value === f.value
      if (f.op === 'neq') return value !== f.value
      if (f.op === 'gt') return value > f.value
      if (f.op === 'gte') return value >= f.value
      if (f.op === 'lt') return value < f.value
      if (f.op === 'lte') return value <= f.value
      if (f.op === 'is') return f.value === 'null' ? value == null : value != null
      if (f.op === 'in') return Array.isArray(f.value) && f.value.includes(value)
      return true
    })
    if (!base) return false
    if (this.orFilters.length === 0) return true
    return this.orFilters.some((f) => {
      if (f.op === 'eq') return String(row[f.field]) === f.value
      if (f.op === 'is' && f.value === 'null') return row[f.field] == null
      if (f.op === 'in') return Array.isArray(f.value) && f.value.includes(row[f.field])
      return false
    })
  }

  private applyFilters(rows: Row[]): Row[] {
    return rows.filter((row) => this.rowMatches(row))
  }

  private applyOrderAndLimit(rows: Row[]): Row[] {
    let out = [...rows]
    for (const sort of this.orderBy) {
      out = out.sort((a, b) => {
        const av = a[sort.field]
        const bv = b[sort.field]
        if (av == null && bv == null) return 0
        if (av == null) return sort.ascending ? -1 : 1
        if (bv == null) return sort.ascending ? 1 : -1
        if (av < bv) return sort.ascending ? -1 : 1
        if (av > bv) return sort.ascending ? 1 : -1
        return 0
      })
    }
    if (this.offsetValue) out = out.slice(this.offsetValue)
    if (typeof this.rowLimit === 'number') out = out.slice(0, this.rowLimit)
    return out
  }

  private assignId(table: string): string {
    this.state.idCounter += 1
    return `${table}-${this.state.idCounter}`
  }

  private async execute(): Promise<{ data: any; error: Error | null; count?: number | null }> {
    const action = this.action ?? 'select'
    const table = this.getTable()

    if (this.state.failOn && this.state.failOn.table === this.table && this.state.failOn.op === action) {
      throw new Error(`injected ${action} failure on ${this.table}`)
    }

    if (action === 'select') {
      const filtered = this.applyFilters(table)
      const count = filtered.length
      const rows = this.applyOrderAndLimit(filtered)
      if (this.selectOptions.head === true) {
        return { data: null, error: null, count }
      }
      return {
        data: applyProjection(rows, this.selectColumns),
        error: null,
        count: this.selectOptions.count ? count : null,
      }
    }

    if (action === 'insert') {
      // Minimal, targeted unique-constraint simulation — just the one real
      // index this fake needs to exercise (messages_org_idempotency_key_idx,
      // scoped by organization_id+idempotency_key, NULL-excluded), not a
      // general constraint system. Lets tests reproduce the true-concurrency
      // race (two inserts with the same key) that markContacted()'s 23505
      // handling exists for.
      if (this.table === 'messages') {
        for (const row of this.payloadRows) {
          if (row.idempotency_key != null) {
            const clash = table.some(
              (existing) => existing.organization_id === row.organization_id && existing.idempotency_key === row.idempotency_key,
            )
            if (clash) {
              const conflictError = Object.assign(
                new Error('duplicate key value violates unique constraint "messages_org_idempotency_key_idx"'),
                { code: '23505' },
              )
              return { data: null, error: conflictError }
            }
          }
        }
      }
      // outcomes_org_event_key_idx: partial unique (organization_id, event_key)
      // where event_key is not null. Historical rows (NULL key) never clash.
      if (this.table === 'outcomes') {
        for (const row of this.payloadRows) {
          if (row.event_key != null) {
            const clash = table.some(
              (existing) => existing.organization_id === row.organization_id && existing.event_key === row.event_key,
            )
            if (clash) {
              const conflictError = Object.assign(
                new Error('duplicate key value violates unique constraint "outcomes_org_event_key_idx"'),
                { code: '23505' },
              )
              return { data: null, error: conflictError }
            }
          }
        }
      }
      const inserted = this.payloadRows.map((row) => {
        const next = computeGeneratedColumns(this.table, clone(row))
        if (!next.id) next.id = this.assignId(this.table)
        table.push(next)
        return next
      })
      return {
        data: this.returning ? applyProjection(inserted, this.selectColumns) : null,
        error: null,
      }
    }

    if (action === 'update') {
      const matched = this.applyFilters(table)
      for (const row of matched) {
        Object.assign(row, this.updatePatch)
        Object.assign(row, computeGeneratedColumns(this.table, row))
      }
      return {
        data: this.returning ? applyProjection(matched, this.selectColumns) : null,
        error: null,
      }
    }

    if (action === 'upsert') {
      const conflictFields = (this.upsertOnConflict ?? '').split(',').map((f) => f.trim()).filter(Boolean)
      const affected: Row[] = []
      for (const payload of this.payloadRows) {
        const next = computeGeneratedColumns(this.table, clone(payload))
        // ON CONFLICT DO NOTHING: a repeated canonical outcome event is dropped.
        if (this.upsertIgnoreDuplicates && this.table === 'outcomes' && next.event_key != null) {
          const clash = table.some(
            (row) => row.organization_id === next.organization_id && row.event_key === next.event_key,
          )
          if (clash) continue
        }
        let existing: Row | undefined
        if (conflictFields.length > 0) {
          existing = table.find((row) => conflictFields.every((f) => row[f] === next[f]))
        }
        if (existing) {
          Object.assign(existing, next)
          Object.assign(existing, computeGeneratedColumns(this.table, existing))
          affected.push(existing)
        } else {
          if (!next.id) next.id = this.assignId(this.table)
          table.push(next)
          affected.push(next)
        }
      }
      return {
        data: this.returning ? applyProjection(affected, this.selectColumns) : null,
        error: null,
      }
    }

    if (action === 'delete') {
      const matched = this.applyFilters(table)
      this.state.tables[this.table] = table.filter((row) => !matched.includes(row))
      return {
        data: this.returning ? applyProjection(matched, this.selectColumns) : null,
        error: null,
      }
    }

    return { data: null, error: null }
  }
}

export function createFakeSupabase(
  seed: Partial<Record<string, Row[]>> = {},
  options: { failOn?: { table: string; op: FailOp } } = {},
) {
  const tables: Record<string, Row[]> = {
    identity_assignments: [],
    revenue_identities: [],
    contact_points: [],
    outreach_artifacts: [],
    prepared_email_drafts: [],
    email_messages: [],
    email_mailboxes: [],
    email_sending_policies: [],
    email_send_attempts: [],
    email_delivery_events: [],
    email_suppressions: [],
    leads: [],
    messages: [],
    outcomes: [],
    conversation_states: [],
    relay_events: [],
  }

  for (const [table, rows] of Object.entries(seed)) {
    tables[table] = (rows ?? []).map((row) => computeGeneratedColumns(table, clone(row)))
  }

  const state: FakeState = {
    tables,
    idCounter: 0,
    rpcCalls: [],
    failOn: options.failOn,
  }

  const client = {
    from(table: string) {
      return new FakeQueryBuilder(state, table)
    },
    /**
     * Snapshot/restore transaction, so tests can prove that a failure inside a
     * write path rolls every dependent row back instead of committing partial
     * state. Mirrors the physical-transaction contract without a database.
     */
    async transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const snapshot = JSON.stringify(state.tables)
      try {
        const txClient = {
          from(table: string) {
            return new FakeQueryBuilder(state, table)
          },
          rpc: client.rpc,
          provider: 'postgres' as const,
          inTransaction: true,
          transaction: client.transaction,
        }
        return await fn(txClient)
      } catch (error) {
        // Restore in place so callers holding the `tables` reference see the
        // rollback too.
        const restored = JSON.parse(snapshot) as Record<string, Row[]>
        for (const key of Object.keys(state.tables)) delete state.tables[key]
        Object.assign(state.tables, restored)
        throw error
      }
    },
    async rpc(fn: string, args: Record<string, unknown> | null) {
      state.rpcCalls.push({ fn, args })
      if (fn === 'emit_relay_event' && args) {
        state.tables.relay_events.push({
          id: `relay-event-${state.rpcCalls.length}`,
          organization_id: args.p_org_id,
          event_type: args.p_event_type,
          entity_type: args.p_entity_type,
          entity_id: args.p_entity_id,
          payload: args.p_payload,
        })
      }
      if (fn === 'submit_upwork_application' && args) {
        const apps = (state.tables.upwork_applications ??= [])
        const existing = apps.find((row) => row.job_id === args.p_job_id)
        if (existing) return { data: existing.id, error: null }
        const id = `uapp-${state.rpcCalls.length}`
        apps.push({
          id,
          organization_id: args.p_org_id,
          job_id: args.p_job_id,
          rep_id: args.p_rep_id,
          revenue_identity_id: args.p_revenue_identity_id ?? null,
          person_profile_id: args.p_person_profile_id ?? null,
          submitted_at: new Date().toISOString(),
          proposal_text: args.p_proposal_text,
          proposal_version_id: null,
          connects_spent: args.p_connects_spent ?? null,
          boost_connects: args.p_boost_connects ?? 0,
          screening_answers: [],
          fit_score: args.p_fit_score ?? null,
          fit_reason: args.p_fit_reason ?? '',
          risks: typeof args.p_risks === 'string' ? JSON.parse(args.p_risks) : (args.p_risks ?? []),
          profile_match: typeof args.p_profile_match === 'string' ? JSON.parse(args.p_profile_match) : (args.p_profile_match ?? null),
          fit_evidence_retrospective: false,
          status: 'submitted',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        const job = (state.tables.upwork_jobs ?? []).find((row) => row.id === args.p_job_id)
        if (job) {
          job.status = 'APPLIED'
          if (args.p_revenue_identity_id) job.revenue_identity_id = args.p_revenue_identity_id
        }
        return { data: id, error: null }
      }
      if (fn === 'transfer_assigned_tasks' && args) {
        const org = args.p_org
        const from = typeof args.p_from === 'string' ? args.p_from : null
        const to = args.p_to
        const actor = args.p_actor
        const taskIds = Array.isArray(args.p_task_ids) ? (args.p_task_ids as string[]) : null
        const businessDate = typeof args.p_business_date === 'string' ? args.p_business_date : null
        const profileId = typeof args.p_profile_id === 'string' ? args.p_profile_id : null
        const dryRun = Boolean(args.p_dry_run)
        const policy = args.p_conflict_policy === 'SKIP' ? 'SKIP' : 'ABORT'
        const tasks = (state.tables.assigned_tasks ??= [])
        const active = (state.tables.reps ?? []).some(
          (row) => row.id === to && row.organization_id === org && row.active,
        )
        if (!active) return { data: { status: 'invalid_target', transferred: 0 }, error: null }

        const dueBefore = businessDate ? `${businessDate}T23:59:59.999Z` : null
        const candidates = tasks.filter((row) =>
          row.organization_id === org
          && ['OPEN', 'IN_PROGRESS', 'WAITING'].includes(row.status)
          && (profileId ? row.profile_id === profileId : from ? row.assignee_rep_id === from : true)
          && (!taskIds || taskIds.includes(row.id))
          && (!dueBefore || !row.due_at || String(row.due_at) <= dueBefore))

        const conflicts: Row[] = []
        const selected: Row[] = []
        for (const row of candidates) {
          const clash = row.kind === 'REVIEW' && tasks.some((other) =>
            other.organization_id === org
            && other.assignee_rep_id === to
            && other.kind === 'REVIEW'
            && ['OPEN', 'IN_PROGRESS'].includes(other.status)
            && other.title === row.title)
          if (clash) {
            conflicts.push({ id: row.id, title: row.title, reason: 'open_review_exists' })
            if (policy !== 'SKIP') {
              return { data: { status: 'conflict', conflicts, transferred: 0 }, error: null }
            }
            continue
          }
          selected.push(row)
        }

        const shape = (row: Row) => ({
          id: row.id,
          title: row.title,
          status: row.status,
          kind: row.kind,
          assignee_rep_id: row.assignee_rep_id,
          profile_id: row.profile_id ?? null,
          revenue_identity_id: row.revenue_identity_id ?? null,
          lead_id: row.lead_id ?? null,
          due_at: row.due_at ?? null,
        })

        if (dryRun) {
          return {
            data: { status: 'preview', tasks: selected.map(shape), conflicts, count: selected.length, transferred: 0 },
            error: null,
          }
        }

        let transferred = 0
        for (const row of selected) {
          const previous = row.assignee_rep_id
          row.assignee_rep_id = to
          row.previous_assignee_rep_id = previous
          row.transfer_requested_by = null
          row.transfer_requested_to = null
          row.transfer_reason = null
          row.updated_at = new Date().toISOString()
          transferred += 1
          ;(state.tables.task_events ??= []).push({
            id: `evt-${state.rpcCalls.length}-${row.id}`,
            organization_id: org,
            task_id: row.id,
            event_type: 'TASK_REASSIGNED',
            actor_rep_id: actor,
            metadata: {
              previous_assignee_rep_id: previous,
              new_assignee_rep_id: to,
              reason: profileId ? 'Profile responsibility transfer' : 'Authorized backup transfer',
              profile_id: profileId,
              transfer: true,
            },
          })
        }
        return {
          data: { status: 'applied', tasks: selected.map(shape), conflicts, count: transferred, transferred },
          error: null,
        }
      }
      return { data: null, error: null }
    },
  }

  return {
    client,
    tables,
    rpcCalls: state.rpcCalls,
    setFailOn(failOn?: { table: string; op: FailOp }) {
      state.failOn = failOn
    },
  }
}
