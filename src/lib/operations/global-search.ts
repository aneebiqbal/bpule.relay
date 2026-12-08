import type { DbClient } from '@/lib/db/types'
/**
 * Grouped global search for Cmd-K: People, Companies, Leads, Tasks,
 * Conversations, Knowledge, Opportunities, Jobs, Accounts, Projects.
 * Every read is scoped (operational scope), narrow and capped; a search term
 * never widens what the viewer could open directly.
 */
import type { AuthContext } from '@/lib/auth/organization'
import { isMissingRelation, isSchemaNotReady } from '@/lib/operations/db-errors'
import { leadLabel } from '@/lib/operations/labels'
import type { OperationalScope } from '@/lib/operations/scope'

import type { SearchGroupKey, SearchGroups, SearchHit } from '@/lib/operations/search-shared'
export { SEARCH_GROUP_LABEL } from '@/lib/operations/search-shared'
export type { SearchGroupKey, SearchGroups, SearchHit }

const PER_GROUP = 5

/** Strip PostgREST filter syntax and wildcards from user input. */
export function sanitizeSearchTerm(raw: string | null | undefined): string {
  return (raw ?? '')
    .replace(/[%,()\\*:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
}

export interface SearchInput {
  people: Array<{ id: string; name: string }>
  leads: Array<{
    id: string
    contact_name: string | null
    company: string | null
    company_key: string | null
    contact_title: string | null
  }>
  /** Lead ids that have a live conversation (sent or received). */
  conversationLeadIds: Set<string>
  tasks: Array<{ id: string; title: string; status: string; assigneeName: string | null }>
  /** People links go to Rep 360 only for managers/admins. */
  canOpenRep: boolean
  term: string
  /** Published company knowledge entries. */
  knowledge?: Array<{ id: string; title: string; category: string | null }>
  /** Opportunity dossiers; open dossiers rank first. */
  opportunities?: Array<{ id: string; title: string; companyName: string | null; status: string }>
  /** Canonical job listings. */
  jobs?: Array<{ id: string; title: string; company: string | null }>
  /** Companies (the canonical account record). */
  accounts?: Array<{ id: string; key: string; name: string; domain?: string | null }>
  /** Portfolio projects, linked to the profile that owns them. */
  projects?: Array<{ id: string; title: string; profileId: string | null }>
}

/** Pure: shape raw rows into ranked, de-duplicated groups. */
export function buildSearchGroups(input: SearchInput): SearchGroups {
  const t = input.term.toLowerCase()
  const startsFirst = <T>(rows: T[], text: (r: T) => string) =>
    [...rows].sort((a, b) => Number(!text(a).toLowerCase().startsWith(t)) - Number(!text(b).toLowerCase().startsWith(t)))

  const companies = new Map<string, SearchHit>()
  for (const lead of startsFirst(input.leads, (l) => l.company ?? '')) {
    if (!lead.company_key || !lead.company?.toLowerCase().includes(t)) continue
    if (companies.has(lead.company_key)) continue
    companies.set(lead.company_key, {
      id: lead.company_key,
      label: lead.company,
      detail: null,
      href: `/accounts/${encodeURIComponent(lead.company_key)}`,
    })
  }

  const matches = (value: string | null | undefined) => (value ?? '').toLowerCase().includes(t)
  const OPEN_FIRST: Record<string, number> = { OPEN: 0, QUALIFIED: 1, CONVERTED: 2, ARCHIVED: 3 }
  const statusRank = (status: string) => OPEN_FIRST[status] ?? 4

  return {
    people: startsFirst(input.people, (p) => p.name)
      .slice(0, PER_GROUP)
      .map((p) => ({ id: p.id, label: p.name, detail: null, href: input.canOpenRep ? `/team/${p.id}` : '/performance' })),
    companies: [...companies.values()].slice(0, PER_GROUP),
    leads: startsFirst(input.leads, (l) => l.contact_name ?? l.company ?? '')
      .slice(0, PER_GROUP)
      .map((l) => ({ id: l.id, label: leadLabel(l.contact_name, l.company), detail: l.contact_title, href: `/leads/${l.id}` })),
    tasks: startsFirst(input.tasks, (x) => x.title)
      .slice(0, PER_GROUP)
      .map((x) => ({
        id: x.id,
        label: x.title,
        detail: [x.assigneeName, x.status === 'IN_PROGRESS' ? 'In progress' : x.status === 'OPEN' ? 'Open' : null].filter(Boolean).join(' · ') || null,
        // Deep link contract: a task result opens that task (/tasks?task=…).
        href: `/tasks?task=assigned:${x.id}`,
      })),
    conversations: input.leads
      .filter((l) => input.conversationLeadIds.has(l.id))
      .slice(0, PER_GROUP)
      .map((l) => ({ id: `c:${l.id}`, label: leadLabel(l.contact_name, l.company), detail: 'Conversation', href: `/chats?lead=${l.id}` })),
    knowledge: startsFirst((input.knowledge ?? []).filter((k) => matches(k.title)), (k) => k.title)
      .slice(0, PER_GROUP)
      .map((k) => ({ id: k.id, label: k.title, detail: k.category, href: '/admin/knowledge' })),
    opportunities: (input.opportunities ?? [])
      .filter((o) => matches(o.title) || matches(o.companyName))
      .sort(
        (a, b) =>
          statusRank(a.status) - statusRank(b.status) ||
          Number(!a.title.toLowerCase().startsWith(t)) - Number(!b.title.toLowerCase().startsWith(t)),
      )
      .slice(0, PER_GROUP)
      .map((o) => ({ id: o.id, label: o.title, detail: o.companyName, href: `/opportunities/${o.id}` })),
    jobs: startsFirst((input.jobs ?? []).filter((j) => matches(j.title) || matches(j.company)), (j) => j.title)
      .slice(0, PER_GROUP)
      .map((j) => ({ id: j.id, label: j.title, detail: j.company, href: `/jobs/${j.id}` })),
    accounts: startsFirst((input.accounts ?? []).filter((a) => matches(a.name)), (a) => a.name)
      .slice(0, PER_GROUP)
      .map((a) => ({ id: a.id, label: a.name, detail: a.domain ?? null, href: `/accounts/${encodeURIComponent(a.key)}` })),
    projects: startsFirst((input.projects ?? []).filter((p) => matches(p.title)), (p) => p.title)
      .slice(0, PER_GROUP)
      .map((p) => ({ id: p.id, label: p.title, detail: null, href: `/team/profiles/${p.profileId ?? ''}` })),
  }
}

export function emptySearchGroups(): SearchGroups {
  return {
    people: [],
    companies: [],
    leads: [],
    tasks: [],
    conversations: [],
    knowledge: [],
    opportunities: [],
    jobs: [],
    accounts: [],
    projects: [],
  }
}

export async function searchOperational(
  client: DbClient,
  auth: AuthContext,
  scope: OperationalScope,
  raw: string,
): Promise<SearchGroups> {
  const term = sanitizeSearchTerm(raw)
  if (term.length < 2) return emptySearchGroups()
  const like = `%${term}%`

  let peopleQ = client.from('reps').select('id, name').eq('organization_id', auth.orgId).ilike('name', like).limit(10)
  if (scope.repIds) peopleQ = peopleQ.in('id', scope.repIds)

  let leadsQ = client
    .from('leads')
    .select('id, contact_name, company, company_key, contact_title')
    .eq('organization_id', auth.orgId)
    .eq('archived', false)
    .or(`contact_name.ilike.${like},company.ilike.${like}`)
    .order('created_at', { ascending: false })
    .limit(25)
  if (scope.repIds) leadsQ = leadsQ.in('owner_rep_id', scope.repIds)

  let tasksQ = client
    .from('assigned_tasks')
    .select('id, title, status, assignee_rep_id')
    .eq('organization_id', auth.orgId)
    .in('status', ['OPEN', 'IN_PROGRESS', 'WAITING'])
    .ilike('title', like)
    .order('created_at', { ascending: false })
    .limit(10)
  if (scope.repIds) tasksQ = tasksQ.in('assignee_rep_id', scope.repIds)

  // V10 surfaces. Every org-scoped read carries the org predicate explicitly;
  // RLS is a backstop, not the boundary. A source that is not migrated yet
  // (or whose shape is not the expected one) contributes nothing rather than
  // failing the whole palette.
  const knowledgeQ = client
    .from('company_knowledge_entries')
    .select('id, title, category')
    .eq('organization_id', auth.orgId)
    .eq('status', 'published')
    .or(`title.ilike.${like},body.ilike.${like}`)
    .order('title', { ascending: true })
    .limit(25)

  const opportunitiesQ = client
    .from('opportunity_dossiers')
    .select('id, title, company_name, status')
    .eq('organization_id', auth.orgId)
    .or(`title.ilike.${like},company_name.ilike.${like}`)
    .order('created_at', { ascending: false })
    .limit(25)

  // jobs is a public listing catalog with no organization column, so the org
  // predicate cannot apply; only live listings are searchable.
  const jobsQ = client
    .from('jobs')
    .select('id, title, company, verification_status')
    .in('verification_status', ['verified_open', 'recently_seen', 'verification_needed'])
    .or(`title.ilike.${like},company.ilike.${like}`)
    .order('last_seen_at', { ascending: false })
    .limit(25)

  const accountsQ = client
    .from('companies')
    .select('id, name, company_key, domain')
    .eq('organization_id', auth.orgId)
    .ilike('name', like)
    .order('name', { ascending: true })
    .limit(25)

  const projectsQ = client
    .from('portfolio_projects')
    .select('id, project_title, profile_id')
    .eq('organization_id', auth.orgId)
    .ilike('project_title', like)
    .order('published_at', { ascending: false })
    .limit(25)

  const [peopleRes, leadsRes, tasksRes, knowledgeRes, opportunitiesRes, jobsRes, accountsRes, projectsRes] =
    await Promise.all([peopleQ, leadsQ, tasksQ, knowledgeQ, opportunitiesQ, jobsQ, accountsQ, projectsQ])
  if (leadsRes.error) throw leadsRes.error
  for (const res of [knowledgeRes, opportunitiesRes, jobsRes, accountsRes, projectsRes]) {
    if (res.error && !isSchemaNotReady(res.error)) throw res.error
  }
  const leads = (leadsRes.data ?? []) as SearchInput['leads']
  const knowledge = (knowledgeRes.data ?? []) as SearchInput['knowledge']
  const opportunities = (opportunitiesRes.data ?? []) as SearchInput['opportunities']
  const jobs = (jobsRes.data ?? []) as SearchInput['jobs']
  // The table column is `company_key`; the group contract uses `key`. Mapping
  // here (not casting) is what keeps the account href from becoming undefined.
  const accounts = ((accountsRes.data ?? []) as Array<{ id: string; name: string; company_key: string; domain: string | null }>).map(
    (row) => ({ id: row.id, key: row.company_key, name: row.name, domain: row.domain }),
  )
  const projects = (projectsRes.data ?? []) as SearchInput['projects']
  const taskRows = tasksRes.error && isMissingRelation(tasksRes.error)
    ? []
    : ((tasksRes.data ?? []) as Array<{ id: string; title: string; status: string; assignee_rep_id: string }>)

  const assigneeIds = [...new Set(taskRows.map((x) => x.assignee_rep_id))]
  const [statesRes, assigneesRes] = await Promise.all([
    leads.length
      ? client
          .from('conversation_states')
          .select('lead_id, last_sent_at, last_reply_at')
          .eq('organization_id', auth.orgId)
          .in('lead_id', leads.map((l) => l.id))
      : Promise.resolve({ data: [] }),
    assigneeIds.length
      ? client.from('reps').select('id, name').eq('organization_id', auth.orgId).in('id', assigneeIds)
      : Promise.resolve({ data: [] }),
  ])
  const conversationLeadIds = new Set(
    ((statesRes.data ?? []) as Array<{ lead_id: string; last_sent_at: string | null; last_reply_at: string | null }>)
      .filter((s) => s.last_reply_at || s.last_sent_at)
      .map((s) => s.lead_id),
  )
  const names = new Map(((assigneesRes.data ?? []) as Array<{ id: string; name: string }>).map((r) => [r.id, r.name]))

  return buildSearchGroups({
    people: (peopleRes.data ?? []) as Array<{ id: string; name: string }>,
    leads,
    conversationLeadIds,
    tasks: taskRows.map((x) => ({ id: x.id, title: x.title, status: x.status, assigneeName: names.get(x.assignee_rep_id) ?? null })),
    canOpenRep: scope.mode !== 'own',
    term,
    knowledge,
    opportunities,
    jobs,
    accounts,
    projects,
  })
}
