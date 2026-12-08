/**
 * V9 canonical company knowledge.
 *
 * Pure projection rules (published + unexpired only, dedupe by key, content
 * hash version) plus service behaviour against a stateful fake DbClient — the
 * same injection style as tests/notification-emitters.test.ts.
 */
import { describe, expect, it } from 'vitest'
import {
  archiveEntry,
  getKnowledgeVersionBlock,
  importMissingKnowledge,
  projectKnowledgeVersionBlock,
  publishEntry,
  reviseEntry,
  upsertEntry,
  type KnowledgeCategory,
  type KnowledgeStatus,
} from '@/lib/knowledge/service'

type Row = Record<string, unknown>

const NOW = new Date('2026-12-10T00:00:00.000Z')

function entryRow(overrides: Partial<Row> = {}): Row {
  return {
    id: 'entry-1',
    organization_id: 'org-a',
    key: 'capability:custom_software',
    category: 'capability',
    title: 'Custom software development',
    body: 'We design and build web and mobile software products.',
    source: 'seed:company-knowledge.ts',
    status: 'published',
    supersedes_id: null,
    version: 1,
    approved_by: null,
    approved_at: null,
    expires_at: null,
    created_by: null,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('projectKnowledgeVersionBlock', () => {
  const row = (overrides: Partial<Row> = {}) => ({
    key: 'a',
    category: 'capability' as KnowledgeCategory,
    title: 'A',
    body: 'Body A',
    source: null,
    status: 'published' as KnowledgeStatus,
    expires_at: null,
    version: 1,
    ...overrides,
  })

  it('keeps only published, unexpired entries and dedupes to the latest version per key', () => {
    const block = projectKnowledgeVersionBlock(
      [
        row({ key: 'b', title: 'B', body: 'Body B' }),
        row({ key: 'a', title: 'A v1', body: 'old' }),
        row({ key: 'a', title: 'A v2', body: 'new', version: 2 }),
        row({ key: 'draft', title: 'Draft', body: 'hidden', status: 'draft' }),
        row({ key: 'archived', title: 'Archived', body: 'hidden', status: 'archived' }),
        row({
          key: 'expired',
          title: 'Expired',
          body: 'hidden',
          expires_at: '2026-12-09T23:59:59.000Z',
        }),
        row({
          key: 'future',
          title: 'Future',
          body: 'kept',
          expires_at: '2026-12-11T00:00:00.000Z',
        }),
      ],
      NOW,
    )

    expect(block.entries.map((entry) => entry.key)).toEqual(['a', 'b', 'future'])
    expect(block.entries.find((entry) => entry.key === 'a')?.body).toBe('new')
    expect(block.generatedAt).toBe(NOW.toISOString())
  })

  it('changes the version stamp when content changes and stays stable otherwise', () => {
    const base = [row()]
    const first = projectKnowledgeVersionBlock(base, NOW)
    const identical = projectKnowledgeVersionBlock([row()], NOW)
    const edited = projectKnowledgeVersionBlock([row({ body: 'Different body' })], NOW)

    expect(first.version).toBe(identical.version)
    expect(edited.version).not.toBe(first.version)
    expect(first.version).toMatch(/^kv-[0-9a-f]{16}$/)
  })

  it('ignores rows whose expiry is exactly now', () => {
    const block = projectKnowledgeVersionBlock(
      [row({ expires_at: NOW.toISOString() })],
      NOW,
    )
    expect(block.entries).toEqual([])
  })
})

/** Minimal PostgREST-shaped stateful fake for the knowledge tables. */
function fakeDb(seed: { entries?: Row[]; revisions?: Row[]; facts?: Row[] } = {}) {
  const tables: Record<string, Row[]> = {
    company_knowledge_entries: seed.entries ?? [],
    company_knowledge_revisions: seed.revisions ?? [],
    facts: seed.facts ?? [],
  }
  let sequence = 1

  function builder(table: string) {
    const filters: Array<{ op: string; column: string; value: unknown }> = []
    const orders: Array<{ column: string; ascending: boolean }> = []
    let limitCount: number | null = null
    let returning = false
    let insertPayload: Row | null = null
    let updatePayload: Row | null = null
    let deleteMode = false

    const matches = (row: Row) =>
      filters.every((filter) => {
        if (filter.op === 'eq') return row[filter.column] === filter.value
        if (filter.op === 'in') return (filter.value as unknown[]).includes(row[filter.column])
        return true
      })

    const collect = () => {
      let rows = tables[table].filter(matches)
      rows = [...rows].sort((a, b) => {
        for (const order of orders) {
          const av = a[order.column]
          const bv = b[order.column]
          if (typeof av === 'number' && typeof bv === 'number') {
            if (av !== bv) return order.ascending ? av - bv : bv - av
            continue
          }
          const as = String(av ?? '')
          const bs = String(bv ?? '')
          if (as !== bs) return order.ascending ? as.localeCompare(bs) : bs.localeCompare(as)
        }
        return 0
      })
      return limitCount == null ? rows : rows.slice(0, limitCount)
    }

    const execute = (): { data: Row[]; error: null } => {
      if (insertPayload) {
        const row = {
          id: `fake-${sequence++}`,
          created_at: '2026-12-10T00:00:00.000Z',
          updated_at: '2026-12-10T00:00:00.000Z',
          ...insertPayload,
        }
        tables[table].push(row)
        return { data: returning ? [row] : [], error: null }
      }
      if (updatePayload) {
        const rows = collect().map((row) => ({ ...row, ...updatePayload }))
        for (let index = 0; index < tables[table].length; index += 1) {
          if (matches(tables[table][index])) tables[table][index] = { ...tables[table][index], ...updatePayload }
        }
        return { data: returning ? rows : [], error: null }
      }
      if (deleteMode) {
        tables[table] = tables[table].filter((row) => !matches(row))
        return { data: [], error: null }
      }
      return { data: collect(), error: null }
    }

    const chain: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'neq', 'in', 'order', 'limit', 'insert', 'update', 'delete']) {
      chain[method] = (...args: unknown[]) => {
        if (method === 'select') returning = true
        else if (method === 'eq') filters.push({ op: 'eq', column: args[0] as string, value: args[1] })
        else if (method === 'neq') filters.push({ op: 'neq', column: args[0] as string, value: args[1] })
        else if (method === 'in') filters.push({ op: 'in', column: args[0] as string, value: args[1] })
        else if (method === 'order') orders.push({ column: args[0] as string, ascending: (args[1] as { ascending?: boolean })?.ascending !== false })
        else if (method === 'limit') limitCount = args[0] as number
        else if (method === 'insert') insertPayload = args[0] as Row
        else if (method === 'update') updatePayload = args[0] as Row
        else if (method === 'delete') deleteMode = true
        return chain
      }
    }
    chain.single = async () => {
      const result = execute()
      if (result.data.length !== 1) return { data: null, error: { message: 'expected one row' } }
      return { data: result.data[0], error: null }
    }
    chain.maybeSingle = async () => {
      const result = execute()
      return { data: result.data[0] ?? null, error: null }
    }
    chain.then = (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) =>
      Promise.resolve(execute()).then(resolve, reject)
    return chain
  }

  return { client: { from: builder } as never, tables }
}

describe('knowledge service', () => {
  it('creates a draft v1 with a revision, then a superseding draft v2 on edit', async () => {
    const db = fakeDb()
    const first = await upsertEntry(db.client, {
      orgId: 'org-a',
      actorRepId: 'rep-a',
      key: 'capability:custom_software',
      category: 'capability',
      title: 'Custom software development',
      body: 'First body.',
    })
    expect(first.version).toBe(1)
    expect(first.status).toBe('draft')
    expect(first.supersedesId).toBeNull()

    const second = await upsertEntry(db.client, {
      orgId: 'org-a',
      actorRepId: 'rep-a',
      key: 'capability:custom_software',
      category: 'capability',
      title: 'Custom software development',
      body: 'Second body.',
    })
    expect(second.version).toBe(2)
    expect(second.status).toBe('draft')
    expect(second.supersedesId).toBe(first.id)
    expect(db.tables.company_knowledge_entries).toHaveLength(2)
    expect(db.tables.company_knowledge_revisions).toHaveLength(2)
  })

  it('publishes with approval metadata without bumping the version', async () => {
    const db = fakeDb({ entries: [entryRow({ status: 'draft', approved_by: null, approved_at: null })] })
    const published = await publishEntry(db.client, 'org-a', 'entry-1', 'rep-admin')
    expect(published.status).toBe('published')
    expect(published.version).toBe(1)
    expect(published.approvedBy).toBe('rep-admin')
    expect(published.approvedAt).toBeTruthy()
  })

  it('revises into a new draft version linked to the previous one', async () => {
    const db = fakeDb({ entries: [entryRow()] })
    const revised = await reviseEntry(
      db.client,
      'org-a',
      'entry-1',
      { body: 'Edited body.' },
      'rep-a',
      'tightened claim',
    )
    expect(revised.version).toBe(2)
    expect(revised.supersedesId).toBe('entry-1')
    expect(revised.status).toBe('draft')
    expect(db.tables.company_knowledge_revisions.at(-1)).toMatchObject({
      version: 2,
      change_note: 'tightened claim',
    })
  })

  it('archives and never leaks an archived row into the downstream block', async () => {
    const db = fakeDb({ entries: [entryRow()] })
    const archived = await archiveEntry(db.client, 'org-a', 'entry-1')
    expect(archived.status).toBe('archived')

    const block = await getKnowledgeVersionBlock(db.client, 'org-a')
    expect(block.entries).toEqual([])
  })

  it('imports only missing keys and never overwrites existing information', async () => {
    const db = fakeDb({
      entries: [
        entryRow({ key: 'capability:custom_software', status: 'published', body: 'Approved original.' }),
      ],
      facts: [
        {
          label: 'Years shipping',
          value: 'First plan in 10 days',
          fact_type: 'credential',
          organization_id: 'org-a',
        },
      ],
    })

    const result = await importMissingKnowledge(db.client, 'org-a', 'rep-admin')
    expect(result.imported).toContain('fact:years-shipping')
    expect(result.skipped).toContain('capability:custom_software')

    const preserved = db.tables.company_knowledge_entries.find(
      (row) => row.key === 'capability:custom_software',
    )
    expect(preserved?.body).toBe('Approved original.')
    const importedFact = db.tables.company_knowledge_entries.find((row) => row.key === 'fact:years-shipping')
    expect(importedFact).toMatchObject({ status: 'draft', category: 'claim', version: 1 })
  })
})
