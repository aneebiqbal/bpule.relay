'use client'

import { useState, type CSSProperties } from 'react'
import Link from 'next/link'

/**
 * WorkspaceIndex — the eight workspaces as an editorial index, with a live
 * preview that follows the row under the pointer or keyboard focus.
 *
 * The index is the content: every row is a real link to its docs page and is
 * complete without the preview. The preview is an illustration (aria-hidden),
 * drawn from the same sample pipeline as the rest of the page.
 */

type Row = [label: string, meta: string, tag: string, hot?: boolean]

interface Workspace {
  name: string
  text: string
  href: string
  more: string
  caption: string
  rows: Row[]
}

const WORKSPACES: Workspace[] = [
  {
    name: 'Today',
    text: 'The daily queue. What to do next, in order, with the reason beside it.',
    href: '/docs/bd-workflow',
    more: 'The daily workflow',
    caption: 'Four moves, ranked',
    rows: [
      ['Reply to Sarah Chen', 'Replied 2m ago', 'Now', true],
      ['Follow up with TechVista', 'Quiet for 5 days', 'Next'],
      ['Prepare proposal: platform rebuild', 'Due today', 'Today'],
      ['Wait on Client 38', 'Their move', 'Later'],
    ],
  },
  {
    name: 'Inbox',
    text: 'Every conversation across channels, sorted by whose move it is.',
    href: '/docs/follow-ups',
    more: 'Follow-ups and replies',
    caption: 'Sorted by whose move',
    rows: [
      ['Sarah Chen', 'Asked about your process', 'Your move', true],
      ['TechVista', 'Proposal read, no reply', 'Your move'],
      ['Client 38', 'DM sent yesterday', 'Their move'],
      ['DevCore', 'Connection pending', 'Their move'],
    ],
  },
  {
    name: 'Leads',
    text: 'Pipeline stages, scores and the evidence behind every qualification.',
    href: '/docs/leads',
    more: 'Leads and pipeline',
    caption: 'Stage and verdict',
    rows: [
      ['Acme · Sarah Chen', 'In conversation', 'Send', true],
      ['TechVista', 'Proposal sent', 'Send'],
      ['Northwind', 'New', 'Research more'],
      ['Globex', 'New', 'Skip'],
    ],
  },
  {
    name: 'Prospect Check',
    text: 'Research a prospect against a published rubric, then decide: send, dig deeper or skip.',
    href: '/docs/prospect-check',
    more: 'Prospect Check',
    caption: 'Arithmetic, not a guess',
    rows: [
      ['Signals', 'Buying signals found', '5 of 7'],
      ['Completeness', 'What we know about them', '4 of 5'],
      ['Total', 'Signals plus completeness', '9 of 12'],
      ['Verdict', 'Worth your time', 'Send', true],
    ],
  },
  {
    name: 'Jobs & Proposals',
    text: 'Job discovery, fit matching and proposal preparation for freelance and agency work.',
    href: '/docs/jobs',
    more: 'Jobs and proposals',
    caption: 'Matched to a profile',
    rows: [
      ['Platform rebuild', 'Fits: Senior full-stack', 'Due today', true],
      ['API integration', 'Fits: Senior full-stack', 'New'],
      ['Brand system refresh', 'Fits: Design lead', 'New'],
      ['Data pipeline audit', 'Fits: Data engineer', 'Drafted'],
    ],
  },
  {
    name: 'Outreach',
    text: 'Drafts in your voice that reference only facts on file, reviewed by a person before anything sends.',
    href: '/docs/outreach',
    more: 'Outreach',
    caption: 'How a draft is made',
    rows: [
      ['Proof matched', 'Case study from your library', 'Done'],
      ['Draft written', 'In the assigned rep’s voice', 'Done'],
      ['Self-check', 'Only facts that exist on file', 'Done'],
      ['Your review', 'Read it, edit it, send it', 'Waiting', true],
    ],
  },
  {
    name: 'Studio',
    text: 'Turn your expertise into content, so demand arrives already warm.',
    href: '/docs/studio',
    more: 'Studio',
    caption: 'From idea to signal',
    rows: [
      ['Idea', 'How we take ownership of outcomes', 'Kept'],
      ['Draft', 'Ready for your review', 'Review', true],
      ['Published by you', 'LinkedIn · Tuesday', 'Live'],
      ['Signal', 'A prospect viewed the post', 'In Today'],
    ],
  },
  {
    name: 'Team',
    text: 'Who owns what, how the work is spread, and what actually happened.',
    href: '/docs/oversight',
    more: 'Team oversight',
    caption: 'Workload by person',
    rows: [
      ['Amina', '6 open · 2 due today', 'On track'],
      ['Bilal', '4 open · 1 reply waiting', 'Needs a look', true],
      ['Dana', '5 open · follow-up due', 'On track'],
      ['Unowned', 'No leads without an owner', 'Clear'],
    ],
  },
]

function Arrow() {
  return (
    <svg className="rx-arrow" viewBox="0 0 20 12" width="20" height="12" aria-hidden="true" focusable="false">
      <path d="M0 6h18M13 1l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

export function WorkspaceIndex() {
  const [active, setActive] = useState(0)

  return (
    <div className="rx-work__body" data-rx-reveal>
      <ol className="rx-index">
        {WORKSPACES.map((workspace, i) => (
          <li key={workspace.name} data-rx-item style={{ '--n': i } as CSSProperties}>
            <Link
              href={workspace.href}
              className="rx-index__row"
              data-active={active === i}
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
            >
              <span className="rx-index__n">{String(i + 1).padStart(2, '0')}</span>
              <h3 className="rx-index__name">{workspace.name}</h3>
              <p className="rx-index__text">{workspace.text}</p>
              <span className="rx-index__more">
                <span className="rx-sr">Read about </span>
                {workspace.more}
                <Arrow />
              </span>
            </Link>
          </li>
        ))}
      </ol>

      <div className="rx-preview" aria-hidden="true">
        <div className="rx-preview__frame">
          {WORKSPACES.map((workspace, i) => (
            <div key={workspace.name} className="rx-preview__pane" data-active={active === i}>
              <p className="rx-preview__bar">
                <span>Relay</span>
                <span>{workspace.name}</span>
                <span>{String(i + 1).padStart(2, '0')} / 08</span>
              </p>
              <p className="rx-preview__caption">{workspace.caption}</p>
              <ul className="rx-preview__rows">
                {workspace.rows.map(([label, meta, tag, hot], r) => (
                  <li key={label} className={hot ? 'is-hot' : undefined} style={{ '--r': r } as CSSProperties}>
                    <span className="rx-preview__label">{label}</span>
                    <span className="rx-preview__meta">{meta}</span>
                    <span className="rx-preview__tag">{tag}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="rx-preview__note">Sample data. Point at a workspace to look inside.</p>
      </div>
    </div>
  )
}
