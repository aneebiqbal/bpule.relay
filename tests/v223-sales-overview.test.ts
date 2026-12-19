/** V22.3 — Sales overview contracts. */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SalesOverviewView } from '@/components/sales/sales-overview'
import type { SalesOverview } from '@/lib/sales/overview'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8')

const overview: SalesOverview = {
  scope: 'rep',
  signals: [
    { key: 'opportunities', label: 'Fresh qualified opportunities', count: 2, href: '/opportunities' },
    { key: 'replies', label: 'Client replies', count: 1, href: '/chats?view=needs-reply' },
    { key: 'prepared', label: 'Prepared work awaiting review', count: 0, href: '/tasks' },
    { key: 'applications', label: 'Active applications', count: 3, href: '/upwork/applications' },
    { key: 'interviews', label: 'Interviews', count: 0, href: '/upwork/conversations' },
    { key: 'assigned', label: 'Assigned activities', count: 4, href: '/tasks' },
    { key: 'commitments', label: 'Commercial commitments', count: 6, href: '/tasks?view=today' },
  ],
  next: {
    id: 'lead-1',
    title: 'Acme · SaaS engineering requirement',
    subtitle: 'Client replied — your turn',
    href: '/leads/lead-1?tab=conversation',
    actionLabel: 'Reply',
    priority: 'urgent',
    signal: 'replies',
    meta: 'Mehak LinkedIn',
  },
  queue: [
    {
      id: 'lead-1',
      title: 'Acme · SaaS engineering requirement',
      subtitle: 'Client replied — your turn',
      href: '/leads/lead-1?tab=conversation',
      actionLabel: 'Reply',
      priority: 'urgent',
      signal: 'replies',
    },
  ],
}

describe('V223_SALES_OVERVIEW', () => {
  it('V223_SALES_DEFAULT_VIEW: the default Sales view is the overview, a channel deep link is the workspace', () => {
    const page = read('src/app/(app)/sales/page.tsx')
    expect(page).toContain('loadSalesOverview')
    expect(page).toContain('SalesOverviewView')
    expect(page).toContain('SalesWorkspace')
    // The channel workspace is only reached through an explicit channel selection.
    expect(page).toContain('if (selected)')
  })

  it('V223_SALES_SIGNALS: the overview carries the seven canonical acquisition signals', () => {
    const loader = read('src/lib/sales/overview.ts')
    for (const key of [
      'opportunities',
      'replies',
      'prepared',
      'applications',
      'interviews',
      'assigned',
      'commitments',
    ]) {
      expect(loader).toContain(`'${key}'`)
    }
    // No second queue: the queue comes from the canonical ranking pipeline.
    expect(loader).toContain('loadRelayTodayActions')
    expect(loader).toContain('loadUnifiedTasks')
  })

  it('V223_SALES_OVERVIEW_RENDER: one next action is the focal point and every signal is visible', () => {
    const markup = renderToStaticMarkup(
      createElement(SalesOverviewView, {
        overview,
        channels: [{ key: 'linkedin', label: 'LinkedIn' }],
        organizationName: 'Breakthrough Pulse',
        scopeNote: 'your assigned workspaces',
      }),
    )
    expect(markup).toContain('Next action')
    expect(markup).toContain('Acme · SaaS engineering requirement')
    expect(markup).toContain('Client replies')
    expect(markup).toContain('Commercial commitments')
    expect(markup).toContain('What should happen next')
    expect(markup).toContain('Priority queue')
  })

  it('V223_SALES_OVERVIEW_EMPTY: an empty queue states the honest zero instead of inventing work', () => {
    const markup = renderToStaticMarkup(
      createElement(SalesOverviewView, {
        overview: { ...overview, next: null, queue: [] },
        channels: [],
        organizationName: 'Breakthrough Pulse',
        scopeNote: 'your assigned workspaces',
      }),
    )
    expect(markup).toContain('Nothing needs you right now')
    expect(markup).toContain('No channels are assigned to you yet.')
  })
})
