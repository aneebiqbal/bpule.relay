import type { CSSProperties, ReactNode } from 'react'
import Link from 'next/link'
import './landing.css'
import { HeroStage } from './hero-stage'
import { SignalReader } from './signal-reader'
import { ExecutionDemo } from './execution-demo'
import { LandingMotion } from './landing-motion'

/**
 * RelayLanding — from chaos to clarity.
 *
 *   Prologue      hero: scattered signals resolve into the Today workspace
 *   01 Chaos      the work, fragmented across tools and people
 *   02 Intelligence   pick a signal, see what Relay connects it to
 *   03 Coordination   the workspaces, then profiles routed to owners
 *   04 Execution  AI prepares, a person approves and sends
 *   05 Growth     what changes, and for whom
 *   Close         the ask
 *
 * Server-rendered throughout. Two small client islands (SignalReader,
 * ExecutionDemo) carry the interaction; LandingMotion adds scroll motion to
 * markup that is already complete without it.
 */

const SIGNUP = '/signup'

const STAGES = [
  { id: 'chaos', label: 'Chaos' },
  { id: 'intelligence', label: 'Intelligence' },
  { id: 'coordination', label: 'Coordination' },
  { id: 'execution', label: 'Execution' },
  { id: 'growth', label: 'Growth' },
]

/* ── Small building blocks ─────────────────────────────────── */

function Arrow() {
  return (
    <svg className="rx-arrow" viewBox="0 0 20 12" width="20" height="12" aria-hidden="true" focusable="false">
      <path d="M0 6h18M13 1l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

function PrimaryCta({ id, tone = 'accent' }: { id: string; tone?: 'accent' | 'ink' }) {
  return (
    <Link href={SIGNUP} className={`rx-btn rx-btn--${tone}`} data-landing-cta={id} data-rx-magnetic>
      <span>Start free</span>
      <Arrow />
    </Link>
  )
}

/** A heading set line by line, so each line can rise out of its own mask. */
function Lines({ lines }: { lines: ReactNode[] }) {
  return (
    <>
      {lines.map((line, i) => (
        <span key={i} className="rx-l" style={{ '--li': i } as CSSProperties}>
          <span>{line}</span>
          {i < lines.length - 1 ? ' ' : null}
        </span>
      ))}
    </>
  )
}

function Chapter({ n, children }: { n: string; children: ReactNode }) {
  return (
    <p className="rx-chapter">
      <span className="rx-chapter__n">{n}</span>
      <span className="rx-chapter__rule" aria-hidden="true" />
      <span>{children}</span>
    </p>
  )
}

/* ── Hero ──────────────────────────────────────────────────── */

/** "moving parts." arrives out of place and settles: the page's thesis in one phrase. */
const LOOSE: Array<[string, number, number, number]> = [
  ['m', -0.06, 0.187, -6.3],
  ['o', 0.036, -0.165, 4.9],
  ['v', -0.024, 0.11, -3.5],
  ['i', 0.048, -0.088, 7.7],
  ['n', -0.048, 0.143, -4.9],
  ['g', 0.03, -0.198, 5.6],
  [' ', 0.0, 0.0, 0.0],
  ['p', -0.036, -0.132, 4.2],
  ['a', 0.06, 0.165, -7.0],
  ['r', -0.03, -0.099, 6.3],
  ['t', 0.042, 0.132, -4.2],
  ['s', -0.054, -0.165, 5.6],
  ['.', 0.072, 0.11, 0.0],
]

function Hero() {
  return (
    <section id="hero" className="rx-hero" data-section="hero" data-stage="" aria-labelledby="rx-hero-title">
      <div className="rx-wrap rx-hero__grid">
        <p className="rx-hero__eyebrow">
          <span className="rx-dot" aria-hidden="true" />
          The operating system for business growth
        </p>

        <h1 id="rx-hero-title" className="rx-hero__title" aria-label="Growth has too many moving parts.">
          <span className="rx-hero__line" aria-hidden="true">
            Growth has <br className="rx-only-s" />
            too many
          </span>{' '}
          <span className="rx-hero__line rx-hero__line--loose" aria-hidden="true">
            {LOOSE.map(([char, x, y, r], i) =>
              char === ' ' ? (
                ' '
              ) : (
                <span
                  key={i}
                  className="rx-loose"
                  style={{ '--x': `${x}em`, '--y': `${y}em`, '--r': `${r}deg`, '--n': i } as CSSProperties}
                >
                  {char}
                </span>
              ),
            )}
          </span>
        </h1>

        <div className="rx-hero__copy">
          <p className="rx-hero__lead">Meet the system that connects them.</p>
          <p className="rx-hero__sub">
            Relay brings your profiles, people, channels and opportunities into one place, so every lead has context,
            an owner and a next move.
          </p>
          <div className="rx-hero__ctas">
            <PrimaryCta id="hero-primary" />
            <a href="#chaos" className="rx-link">
              See how it works
            </a>
          </div>
          <p className="rx-hero__principle">AI prepares. People make the move.</p>
        </div>

        <div className="rx-hero__stage">
          <HeroStage />
        </div>
      </div>
    </section>
  )
}

/* ── 01 Chaos ──────────────────────────────────────────────── */

interface Fragment {
  tool: string
  note: string
  lines: string[]
  /** left %, top %, width %, rotation°, depth (parallax px) */
  box: [number, number, number, number, number]
  hot?: boolean
  minor?: boolean
}

const FRAGMENTS: Fragment[] = [
  { tool: 'LinkedIn', note: 'Reply waiting', lines: ['“This sounds useful. How do you normally…”', 'Seen by nobody · 2 days'], box: [4, 4, 46, -5, 70], hot: true },
  { tool: 'Spreadsheet', note: 'pipeline_v7_final', lines: ['Stage: “talking?”', 'Last edited: three weeks ago'], box: [44, 0, 50, 4, 30] },
  { tool: 'Team chat', note: '#sales', lines: ['“Who has Acme?”', '“I thought you did.”'], box: [24, 30, 48, 7, 110] },
  { tool: 'Upwork', note: 'Proposal due today', lines: ['Fits which profile?', 'Owner: unassigned'], box: [56, 36, 42, -6, 50], minor: true },
  { tool: 'Inbox', note: 'Three people cc’d', lines: ['Re: Re: Fwd: pricing', 'Nobody has replied'], box: [0, 56, 44, 3, 90] },
  { tool: 'Notes', note: 'Personal', lines: ['Follow up Tue?', 'Ask about budget'], box: [38, 66, 34, -8, 140], minor: true },
  { tool: 'Calendar', note: 'Thursday', lines: ['Intro call, unconfirmed'], box: [66, 74, 34, 5, 60] },
]

const COSTS = [
  ['A reply goes cold', 'because nobody knew it was theirs to answer.'],
  ['A prospect hears from two of you', 'because each profile works alone.'],
  ['The follow-up never happens', 'because it only existed in someone’s head.'],
]

function Chaos() {
  return (
    <section id="chaos" className="rx-chaos" data-section="chaos" data-stage="chaos" aria-labelledby="rx-chaos-title">
      <div className="rx-wrap rx-chaos__grid">
        <div className="rx-chaos__copy" data-rx-reveal>
          <Chapter n="01">Chaos</Chapter>
          <h2 id="rx-chaos-title" className="rx-h2">
            <Lines lines={['The work is', 'everywhere.', <em key="e">The picture is nowhere.</em>]} />
          </h2>
          <p className="rx-body" data-rx-item>
            Client acquisition runs across inboxes, marketplaces, spreadsheets and a dozen conversations. Each tool
            holds a fragment. Nobody holds the whole thing, so growth depends on whoever happens to remember.
          </p>
          <ul className="rx-costs">
            {COSTS.map(([what, why], i) => (
              <li key={what} data-rx-item style={{ '--n': i + 1 } as CSSProperties}>
                <strong>{what}</strong> <span>{why}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="rx-fragments" data-rx-scrub role="group" aria-label="The same pipeline, scattered across seven tools">
          {FRAGMENTS.map((fragment) => (
            <article
              key={fragment.tool}
              className={`rx-frag${fragment.hot ? ' rx-frag--hot' : ''}${fragment.minor ? ' rx-frag--minor' : ''}`}
              style={
                {
                  '--l': `${fragment.box[0]}%`,
                  '--t': `${fragment.box[1]}%`,
                  '--w': `${fragment.box[2]}%`,
                  '--r': `${fragment.box[3]}deg`,
                  '--d': fragment.box[4],
                } as CSSProperties
              }
            >
              <header>
                <h3>{fragment.tool}</h3>
                <span>{fragment.note}</span>
              </header>
              {fragment.lines.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}

/* ── 02 Intelligence ───────────────────────────────────────── */

function Intelligence() {
  return (
    <section
      id="intelligence"
      className="rx-intel"
      data-section="intelligence"
      data-stage="intelligence"
      aria-labelledby="rx-intel-title"
    >
      <div className="rx-wrap">
        <div className="rx-intel__head" data-rx-reveal>
          <Chapter n="02">Intelligence</Chapter>
          <h2 id="rx-intel-title" className="rx-h2 rx-h2--wide">
            <Lines lines={['A signal on its own', 'says very little.', <em key="e">Relay reads the rest.</em>]} />
          </h2>
          <p className="rx-body" data-rx-item>
            Before anything reaches your queue, Relay works out who it is from, what happened before, how well it fits
            and whose move it is. Choose a signal to see the reading.
          </p>
        </div>
        <SignalReader />
      </div>
    </section>
  )
}

/* ── 03 Coordination · workspaces ──────────────────────────── */

const WORKSPACES = [
  { name: 'Today', text: 'The daily queue. What to do next, in order, with the reason beside it.', href: '/docs/bd-workflow', more: 'The daily workflow' },
  { name: 'Inbox', text: 'Every conversation across channels, sorted by whose move it is.', href: '/docs/follow-ups', more: 'Follow-ups and replies' },
  { name: 'Leads', text: 'Pipeline stages, scores and the evidence behind every qualification.', href: '/docs/leads', more: 'Leads and pipeline' },
  { name: 'Prospect Check', text: 'Research a prospect against a published rubric, then decide: send, dig deeper or skip.', href: '/docs/prospect-check', more: 'Prospect Check' },
  { name: 'Jobs & Proposals', text: 'Job discovery, fit matching and proposal preparation for freelance and agency work.', href: '/docs/jobs', more: 'Jobs and proposals' },
  { name: 'Outreach', text: 'Drafts in your voice that reference only facts on file, reviewed by a person before anything sends.', href: '/docs/outreach', more: 'Outreach' },
  { name: 'Studio', text: 'Turn your expertise into content, so demand arrives already warm.', href: '/docs/studio', more: 'Studio' },
  { name: 'Team', text: 'Who owns what, how the work is spread, and what actually happened.', href: '/docs/oversight', more: 'Team oversight' },
]

function Workspaces() {
  return (
    <section
      id="workspaces"
      className="rx-work rx-paper"
      data-section="workspaces"
      data-stage="coordination"
      data-surface="paper"
      aria-labelledby="rx-work-title"
    >
      <div className="rx-wrap">
        <div className="rx-work__head" data-rx-reveal>
          <Chapter n="03">Coordination</Chapter>
          <h2 id="rx-work-title" className="rx-h2 rx-h2--mega">
            <Lines lines={['One system.', 'Eight workspaces.', <em key="e">No seams.</em>]} />
          </h2>
          <p className="rx-body" data-rx-item>
            Each workspace does one job, and all of them share the same leads, profiles and history. Move a deal in
            one and it has moved everywhere.
          </p>
        </div>

        <ol className="rx-index" data-rx-reveal>
          {WORKSPACES.map((workspace, i) => (
            <li key={workspace.name} data-rx-item style={{ '--n': i } as CSSProperties}>
              <Link href={workspace.href} className="rx-index__row">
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
      </div>
    </section>
  )
}

/* ── 03 Coordination · profiles and people ─────────────────── */

const ROUTES = {
  opportunities: ['Platform rebuild', 'Brand system refresh', 'Data pipeline audit'],
  profiles: ['Senior full-stack', 'Design lead', 'Data engineer'],
  owners: ['Amina', 'Bilal', 'Dana'],
}

/** Row centres in a 3-row column, as % of height. */
const ROW_Y = [16.67, 50, 83.33]

function routePath(x1: number, row1: number, x2: number, row2: number) {
  const y1 = ROW_Y[row1]
  const y2 = ROW_Y[row2]
  const mid = (x1 + x2) / 2
  return `M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`
}

function People() {
  // opportunity → profile, then profile → owner. Row 0 is the highlighted route.
  const first: Array<[number, number]> = [
    [0, 0],
    [1, 1],
    [2, 2],
  ]
  const second: Array<[number, number]> = [
    [0, 1],
    [1, 0],
    [2, 2],
  ]
  return (
    <section
      id="teams"
      className="rx-people rx-paper"
      data-section="teams"
      data-stage="coordination"
      data-surface="paper"
      aria-labelledby="rx-people-title"
    >
      <div className="rx-wrap rx-people__grid">
        <figure className="rx-routes" data-rx-reveal>
          <div className="rx-routes__heads" aria-hidden="true">
            <span>Opportunity</span>
            <span>Best-fit profile</span>
            <span>Owner</span>
          </div>
          <div className="rx-routes__body">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
              {first.map(([a, b], i) => (
                <path
                  key={`a${i}`}
                  d={routePath(27, a, 39, b)}
                  className={i === 0 ? 'is-hot' : undefined}
                />
              ))}
              {second.map(([a, b], i) => (
                <path
                  key={`b${i}`}
                  d={routePath(66, a, 78, b)}
                  className={i === 0 ? 'is-hot' : undefined}
                />
              ))}
            </svg>
            <ul className="rx-routes__col">
              {ROUTES.opportunities.map((item, i) => (
                <li key={item} className={i === 0 ? 'is-hot' : undefined}>
                  {item}
                </li>
              ))}
            </ul>
            <ul className="rx-routes__col">
              {ROUTES.profiles.map((item, i) => (
                <li key={item} className={i === 0 ? 'is-hot' : undefined}>
                  {item}
                  {i === 0 ? <small>Fit 86 · three reasons</small> : null}
                </li>
              ))}
            </ul>
            <ul className="rx-routes__col">
              {ROUTES.owners.map((item, i) => (
                <li key={item} className={i === 1 ? 'is-hot' : undefined}>
                  {item}
                  {i === 1 ? <small>Sole owner</small> : null}
                </li>
              ))}
            </ul>
          </div>
          <figcaption>
            Each opportunity is matched to the profile that fits it best, and that profile has exactly one owner.
          </figcaption>
        </figure>

        <div className="rx-people__copy" data-rx-reveal>
          <h2 id="rx-people-title" className="rx-h2">
            <Lines lines={['Every profile knows', 'its strengths.', <em key="e">Every lead knows its owner.</em>]} />
          </h2>

          <div className="rx-pair">
            <div data-rx-item style={{ '--n': 1 } as CSSProperties}>
              <h3>Professional intelligence</h3>
              <p>
                Relay learns what each professional profile is credible for, then scores every opportunity against it.
                A fit score always arrives with its reasons, never as a bare number.
              </p>
              <Link href="/docs/identities" className="rx-link rx-link--ink">
                How revenue identities work
              </Link>
            </div>
            <div data-rx-item style={{ '--n': 2 } as CSSProperties}>
              <h3>Team coordination</h3>
              <p>
                One owner per profile, one owner per lead. Managers see workload, activity and outcomes as they
                happen, without asking anyone for an update.
              </p>
              <Link href="/docs/team" className="rx-link rx-link--ink">
                Inviting and assigning your team
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

/* ── 04 Execution ──────────────────────────────────────────── */

const PRINCIPLES = [
  ['Written in your voice', 'Drafts are calibrated to how you actually write, so a reply sounds like you on a good day.'],
  ['Grounded in evidence', 'Drafts reference only facts that exist on file, matched to proof from your team’s library. Nothing is invented.'],
  ['Sent by a person', 'Relay prepares the move and stops. A human reads it, changes it and decides whether it goes.'],
]

function Execution() {
  return (
    <section
      id="execution"
      className="rx-execsec"
      data-section="execution"
      data-stage="execution"
      aria-labelledby="rx-exec-title"
    >
      <div className="rx-wrap">
        <div className="rx-execsec__head" data-rx-reveal>
          <Chapter n="04">Execution</Chapter>
          <h2 id="rx-exec-title" className="rx-h2 rx-h2--mega">
            <Lines lines={['AI prepares.', <em key="e">People make the move.</em>]} />
          </h2>
        </div>

        <div className="rx-execsec__grid">
          <ol className="rx-principles" data-rx-reveal>
            {PRINCIPLES.map(([title, text], i) => (
              <li key={title} data-rx-item style={{ '--n': i } as CSSProperties}>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
            <li data-rx-item style={{ '--n': 3 } as CSSProperties} className="rx-principles__more">
              <Link href="/ai-policy" className="rx-link">
                Read how Relay uses AI
              </Link>
            </li>
          </ol>
          <ExecutionDemo />
        </div>
      </div>
    </section>
  )
}

/* ── 05 Growth ─────────────────────────────────────────────── */

const OUTCOMES = [
  ['Nothing waits unseen.', 'Every reply, match and overdue follow-up lands in a queue with a name on it.'],
  ['Nobody works a lead twice.', 'Ownership is explicit, so two people never message the same prospect.'],
  ['The record keeps itself.', 'Stages and outcomes are logged as the work happens, not rebuilt on Friday.'],
]

const AUDIENCES = [
  ['Business development teams', 'A daily queue in place of a scavenger hunt: who to answer, who to chase and who to leave alone.'],
  ['Agencies', 'Many profiles and many channels, with one owner for each opportunity and one view of the pipeline.'],
  ['Founders', 'See the whole pipeline without chasing updates, and stay in the conversations that need you.'],
  ['Sales operations', 'Stages, scores and outcomes captured at the source, so reporting reflects what happened.'],
  ['Workforce management', 'Know who is carrying what. Workload, activity and targets, person by person.'],
  ['Client acquisition', 'Marketplace jobs, LinkedIn conversations and email in one workflow, from first signal to signed work.'],
]

function Growth() {
  return (
    <section
      id="growth"
      className="rx-growth rx-paper"
      data-section="growth"
      data-stage="growth"
      data-surface="paper"
      aria-labelledby="rx-growth-title"
    >
      <div className="rx-wrap">
        <div className="rx-growth__head" data-rx-reveal>
          <Chapter n="05">Growth</Chapter>
          <h2 id="rx-growth-title" className="rx-h2 rx-h2--wide">
            <Lines lines={['Growth stops depending', <em key="e">on who remembers.</em>]} />
          </h2>
        </div>

        <ol className="rx-outcomes" data-rx-reveal>
          {OUTCOMES.map(([title, text], i) => (
            <li key={title} data-rx-item style={{ '--n': i } as CSSProperties}>
              <h3>{title}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ol>

        <div className="rx-aud" data-rx-reveal>
          <h3 className="rx-aud__title">Who runs on Relay</h3>
          <dl className="rx-aud__list">
            {AUDIENCES.map(([who, what], i) => (
              <div key={who} data-rx-item style={{ '--n': i } as CSSProperties}>
                <dt>{who}</dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  )
}

/* ── Close ─────────────────────────────────────────────────── */

function Close() {
  // Nine scattered lines gather into one and run on, above the call to action.
  const strands = [4, 15, 27, 38, 50, 62, 73, 85, 96]
  return (
    <section id="start" className="rx-close" data-section="close" data-stage="" data-surface="accent" aria-labelledby="rx-close-title" data-rx-reveal>
      <svg className="rx-close__strands" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        {strands.map((y) => (
          <path key={y} d={`M0 ${y} C28 ${y} 40 16 66 16 L100 16`} />
        ))}
      </svg>
      <div className="rx-wrap rx-close__inner">
        <h2 id="rx-close-title" className="rx-close__title">
          <Lines lines={['Bring the', 'moving parts.']} />
        </h2>
        <div className="rx-close__side">
          <p className="rx-close__lead" data-rx-item>
            Connect your first profile and Relay starts turning signals into next moves. Free to start, no card
            required.
          </p>
          <div className="rx-close__ctas" data-rx-item style={{ '--n': 1 } as CSSProperties}>
            <PrimaryCta id="close-primary" tone="ink" />
            <Link href="/pricing" className="rx-link rx-link--ink">
              See pricing
            </Link>
            <Link href="/docs/getting-started" className="rx-link rx-link--ink">
              Read the setup guide
            </Link>
          </div>
        </div>
      </div>
    </section>
  )
}

/* ── Story rail ────────────────────────────────────────────── */

function StoryRail() {
  return (
    <nav className="rx-rail" aria-label="Story">
      <ol>
        {STAGES.map((stage, i) => (
          <li key={stage.id}>
            <a href={`#${stage.id === 'coordination' ? 'workspaces' : stage.id}`} data-s={stage.id}>
              <span className="rx-rail__n">{String(i + 1).padStart(2, '0')}</span>
              <span className="rx-rail__label">{stage.label}</span>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  )
}

export function RelayLanding() {
  return (
    <div className="rx">
      <Hero />
      <Chaos />
      <Intelligence />
      <Workspaces />
      <People />
      <Execution />
      <Growth />
      <Close />
      <StoryRail />
      <LandingMotion />
    </div>
  )
}
