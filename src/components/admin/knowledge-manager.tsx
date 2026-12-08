'use client'

/**
 * Admin company-knowledge workspace.
 *
 * One editable source: every row is a version, grouped by category, with an
 * inline draft editor and the full revision trail. Publishing is explicit and
 * nothing downstream sees a change until then.
 */
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select } from '@/components/ui/select'
import {
  V4Chip,
  V4Empty,
  V4Error,
  V4Panel,
  V4PanelHeader,
} from '@/components/v4/primitives'
import { Download, Eye, Pencil, Plus, Trash2, X } from 'lucide-react'
import type {
  CompanyKnowledgeEntry,
  CompanyKnowledgeRevision,
  KnowledgeCategory,
  KnowledgeStatus,
} from '@/lib/knowledge/service'

/** UI ordering mirrors the canonical category enum (kept local: this is a client bundle). */
const CATEGORY_OPTIONS: ReadonlyArray<KnowledgeCategory> = [
  'identity',
  'positioning',
  'ideal_customer',
  'service',
  'pricing',
  'capability',
  'portfolio',
  'case_study',
  'achievement',
  'product',
  'team',
  'playbook',
  'policy',
  'claim',
]

function categoryLabel(category: string): string {
  return category.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
}

function formatDate(value: string | null): string {
  if (!value) return '—'
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? new Date(parsed).toLocaleString() : '—'
}

function StatusChip({ status }: { status: KnowledgeStatus }) {
  return (
    <V4Chip tone={status === 'published' ? 'success' : 'neutral'}>
      {status === 'published' ? 'Published' : status === 'draft' ? 'Draft' : 'Archived'}
    </V4Chip>
  )
}

interface ManagerProps {
  initialEntries: CompanyKnowledgeEntry[]
  initialRevisions: CompanyKnowledgeRevision[]
  knowledgeVersion: string
  isAdmin: boolean
}

export function KnowledgeManager({
  initialEntries,
  initialRevisions,
  knowledgeVersion,
  isAdmin,
}: ManagerProps) {
  const [entries, setEntries] = useState(initialEntries)
  const [revisions, setRevisions] = useState(initialRevisions)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState<'all' | KnowledgeStatus>('all')
  const [query, setQuery] = useState('')
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [showNew, setShowNew] = useState(false)

  const latestByKey = useMemo(() => {
    const map = new Map<string, CompanyKnowledgeEntry>()
    for (const entry of entries) {
      const current = map.get(entry.key)
      if (!current || entry.version > current.version) map.set(entry.key, entry)
    }
    return map
  }, [entries])

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const visible = [...latestByKey.values()]
      .filter((entry) => (statusFilter === 'all' ? true : entry.status === statusFilter))
      .filter((entry) =>
        needle
          ? [entry.key, entry.title, entry.body, entry.source ?? ''].some((field) =>
              field.toLowerCase().includes(needle),
            )
          : true,
      )
      .sort((a, b) => a.key.localeCompare(b.key))

    const byCategory = new Map<string, CompanyKnowledgeEntry[]>()
    for (const entry of visible) {
      const list = byCategory.get(entry.category) ?? []
      list.push(entry)
      byCategory.set(entry.category, list)
    }
    return CATEGORY_OPTIONS.filter((category) => byCategory.has(category)).map((category) => ({
      category,
      entries: byCategory.get(category)!,
    }))
  }, [latestByKey, query, statusFilter])

  async function callApi(url: string, init?: RequestInit) {
    const response = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...init,
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Request failed.')
    return data as {
      entry?: CompanyKnowledgeEntry
      entries?: CompanyKnowledgeEntry[]
      revisions?: CompanyKnowledgeRevision[]
      result?: { imported: string[]; skipped: string[] }
    }
  }

  async function reload() {
    const data = await callApi('/api/knowledge')
    setEntries(data.entries ?? [])
    setRevisions(data.revisions ?? [])
  }

  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    setError(null)
    try {
      await action()
      await reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something failed.')
    } finally {
      setBusy(false)
    }
  }

  function revisionsForKey(key: string): CompanyKnowledgeRevision[] {
    const ids = new Set(entries.filter((entry) => entry.key === key).map((entry) => entry.id))
    return revisions
      .filter((revision) => ids.has(revision.entryId))
      .sort((a, b) => b.version - a.version || b.createdAt.localeCompare(a.createdAt))
  }

  const counts = {
    all: latestByKey.size,
    published: [...latestByKey.values()].filter((entry) => entry.status === 'published').length,
    draft: [...latestByKey.values()].filter((entry) => entry.status === 'draft').length,
    archived: [...latestByKey.values()].filter((entry) => entry.status === 'archived').length,
  }

  return (
    <div className="space-y-5">
      {error ? (
        <V4Error
          message={error}
          onRetry={() => {
            setError(null)
            void reload()
          }}
        />
      ) : null}

      {!isAdmin ? (
        <div className="flex items-start gap-3 rounded-xl bg-bone px-4 py-3 ring-1 ring-line">
          <Eye className="mt-0.5 size-4 shrink-0 text-stone" aria-hidden="true" />
          <div>
            <p className="text-sm font-medium text-ink">Read-only</p>
            <p className="text-xs text-stone">
              Knowledge is edited by admins only. Reps can view the approved version.
            </p>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <Select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as 'all' | KnowledgeStatus)}
            className="h-8 w-auto min-w-[8rem]"
          >
            <option value="all">All ({counts.all})</option>
            <option value="published">Published ({counts.published})</option>
            <option value="draft">Draft ({counts.draft})</option>
            <option value="archived">Archived ({counts.archived})</option>
          </Select>
          <Input
            aria-label="Search knowledge"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search title, body or key"
            className="h-8 w-full min-w-[12rem] flex-1"
          />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void run(() =>
                callApi('/api/knowledge', {
                  method: 'POST',
                  body: JSON.stringify({ action: 'import' }),
                }),
              )
            }
            disabled={busy}
            loading={busy}
          >
            <Download className="size-3.5" aria-hidden />
            Import
          </Button>
          <a
            href="/api/knowledge?format=export"
            download="relay-knowledge.json"
            className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border-line bg-bone px-3 text-[0.8rem] font-medium text-ink transition-colors hover:bg-bone-raised"
          >
            <Download className="size-3.5" aria-hidden />
            Export
          </a>
          {isAdmin ? (
            <Button variant="orange" size="sm" onClick={() => setShowNew((show) => !show)} disabled={busy}>
              {showNew ? <X className="size-3.5" aria-hidden /> : <Plus className="size-3.5" aria-hidden />}
              New entry
            </Button>
          ) : null}
        </div>
      </div>

      {isAdmin && showNew ? (
        <NewEntryForm
          busy={busy}
          onCreate={(input) =>
            void run(async () => {
              await callApi('/api/knowledge', {
                method: 'POST',
                body: JSON.stringify(input),
              })
              setShowNew(false)
            })
          }
        />
      ) : null}

      {groups.length === 0 ? (
        <V4Empty
          title={entries.length === 0 ? 'No company knowledge yet' : 'No entries match this filter'}
          body={
            entries.length === 0
              ? 'Import the approved static knowledge and existing facts, or create an entry.'
              : 'Try a different status or search.'
          }
        />
      ) : (
        groups.map((group) => (
          <section key={group.category} className="space-y-2.5">
            <div className="flex items-center gap-2">
              <h2 className="text-[13px] font-medium uppercase tracking-[0.14em] text-stone">
                {categoryLabel(group.category)}
              </h2>
              <span className="text-mono-medium text-xs text-stone">{group.entries.length}</span>
            </div>
            <V4Panel padded={false} innerClassName="divide-y divide-line/60">
              {group.entries.map((entry) => (
                <article key={`${entry.key}:${entry.version}`} className="px-4 py-3.5 sm:px-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium text-ink">{entry.title}</p>
                        <StatusChip status={entry.status} />
                        <span className="text-mono-medium text-[10px] text-stone">v{entry.version}</span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-graphite">
                        {entry.body}
                      </p>
                      <p className="mt-1.5 truncate text-[11px] text-stone">
                        {entry.key}
                        {entry.source ? ` · ${entry.source}` : ''}
                        {entry.expiresAt ? ` · expires ${formatDate(entry.expiresAt)}` : ''}
                      </p>
                    </div>
                    {isAdmin ? (
                      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                        {entry.status !== 'published' ? (
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={busy}
                            onClick={() =>
                              void run(() =>
                                callApi(`/api/knowledge/${entry.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ action: 'publish' }),
                                }),
                              )
                            }
                          >
                            Publish
                          </Button>
                        ) : null}
                        {entry.status !== 'archived' ? (
                          <Button
                            variant="ghost"
                            size="xs"
                            disabled={busy}
                            onClick={() =>
                              void run(() =>
                                callApi(`/api/knowledge/${entry.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ action: 'archive' }),
                                }),
                              )
                            }
                          >
                            Archive
                          </Button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => setEditingKey((current) => (current === entry.key ? null : entry.key))}
                          disabled={busy}
                          aria-label={`Edit ${entry.title}`}
                          className="flex size-7 items-center justify-center rounded-lg text-stone transition-colors hover:bg-bone-raised hover:text-ink disabled:opacity-50"
                        >
                          <Pencil className="size-3.5" aria-hidden />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void run(() =>
                              callApi(`/api/knowledge/${entry.id}`, { method: 'DELETE' }),
                            )
                          }
                          disabled={busy}
                          aria-label={`Delete ${entry.title}`}
                          className="flex size-7 items-center justify-center rounded-lg text-stone transition-colors hover:bg-status-danger/10 hover:text-status-danger disabled:opacity-50"
                        >
                          <Trash2 className="size-3.5" aria-hidden />
                        </button>
                      </div>
                    ) : null}
                  </div>

                  {editingKey === entry.key ? (
                    <EntryEditor
                      entry={entry}
                      revisions={revisionsForKey(entry.key)}
                      busy={busy}
                      onCancel={() => setEditingKey(null)}
                      onSave={(patch, note) =>
                        void run(async () => {
                          await callApi(`/api/knowledge/${entry.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ action: 'update', ...patch, note }),
                          })
                          setEditingKey(null)
                        })
                      }
                    />
                  ) : null}
                </article>
              ))}
            </V4Panel>
          </section>
        ))
      )}

      <p className="text-[11px] text-stone">
        Authoritative downstream version: <span className="font-mono">{knowledgeVersion}</span>
      </p>
    </div>
  )
}

function EntryEditor({
  entry,
  revisions,
  busy,
  onSave,
  onCancel,
}: {
  entry: CompanyKnowledgeEntry
  revisions: CompanyKnowledgeRevision[]
  busy: boolean
  onSave: (patch: { title: string; body: string; expiresAt: string | null }, note: string) => void
  onCancel: () => void
}) {
  const [title, setTitle] = useState(entry.title)
  const [body, setBody] = useState(entry.body)
  const [expiresAt, setExpiresAt] = useState(entry.expiresAt ? entry.expiresAt.slice(0, 10) : '')
  const [note, setNote] = useState('')

  return (
    <div className="mt-4 space-y-3 rounded-xl bg-bone-raised p-4 ring-1 ring-line/70">
      <div className="grid gap-1.5">
        <Label htmlFor={`title-${entry.id}`}>Title</Label>
        <Input id={`title-${entry.id}`} value={title} onChange={(event) => setTitle(event.target.value)} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`body-${entry.id}`}>Body (exactly what a draft may say)</Label>
        <Textarea id={`body-${entry.id}`} rows={4} value={body} onChange={(event) => setBody(event.target.value)} />
      </div>
      <div className="grid gap-1.5 sm:max-w-[14rem]">
        <Label htmlFor={`expiry-${entry.id}`}>Expires at (optional)</Label>
        <Input
          id={`expiry-${entry.id}`}
          type="date"
          value={expiresAt}
          onChange={(event) => setExpiresAt(event.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`note-${entry.id}`}>Change note (recorded in history)</Label>
        <Input id={`note-${entry.id}`} value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="orange"
          size="sm"
          disabled={busy || !title.trim() || !body.trim()}
          loading={busy}
          onClick={() =>
            onSave(
              { title: title.trim(), body: body.trim(), expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null },
              note.trim(),
            )
          }
        >
          Save new version
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>

      <div className="border-t border-line/70 pt-3">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-stone">History</p>
        {revisions.length === 0 ? (
          <p className="mt-2 text-xs text-stone">No revisions recorded.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {revisions.map((revision) => (
              <li key={revision.id} className="text-xs text-graphite">
                <span className="font-mono text-[11px] text-stone">v{revision.version}</span>
                {' · '}
                <span className="font-medium text-ink">{revision.title}</span>
                {revision.changeNote ? <span className="text-stone"> — {revision.changeNote}</span> : null}
                <span className="block text-[11px] text-stone">{formatDate(revision.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

function NewEntryForm({
  busy,
  onCreate,
}: {
  busy: boolean
  onCreate: (input: {
    category: KnowledgeCategory
    title: string
    body: string
    source: string | null
    expiresAt: string | null
  }) => void
}) {
  const [category, setCategory] = useState<KnowledgeCategory>('capability')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [source, setSource] = useState('')
  const [expiresAt, setExpiresAt] = useState('')

  return (
    <V4Panel>
      <V4PanelHeader
        eyebrow="New entry"
        title="Create a draft"
        hint="It becomes version 1 and stays out of drafts downstream until published."
      />
      <form
        className="mt-4 grid gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (!title.trim() || !body.trim()) return
          onCreate({
            category,
            title: title.trim(),
            body: body.trim(),
            source: source.trim() || null,
            expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
          })
          setTitle('')
          setBody('')
          setSource('')
          setExpiresAt('')
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="knowledge-category">Category</Label>
            <Select
              id="knowledge-category"
              value={category}
              onChange={(event) => setCategory(event.target.value as KnowledgeCategory)}
            >
              {CATEGORY_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {categoryLabel(option)}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="knowledge-source">Source (optional)</Label>
            <Input
              id="knowledge-source"
              value={source}
              onChange={(event) => setSource(event.target.value)}
              placeholder="e.g. approved positioning doc"
            />
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="knowledge-title">Title</Label>
          <Input
            id="knowledge-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g. Custom software development"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="knowledge-body">Body</Label>
          <Textarea
            id="knowledge-body"
            rows={3}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            placeholder="One verifiable statement, present tense."
          />
        </div>
        <div className="grid gap-1.5 sm:max-w-[14rem]">
          <Label htmlFor="knowledge-expiry">Expires at (optional)</Label>
          <Input
            id="knowledge-expiry"
            type="date"
            value={expiresAt}
            onChange={(event) => setExpiresAt(event.target.value)}
          />
        </div>
        <div>
          <Button variant="orange" type="submit" disabled={busy || !title.trim() || !body.trim()} loading={busy}>
            Create draft
          </Button>
        </div>
      </form>
    </V4Panel>
  )
}
