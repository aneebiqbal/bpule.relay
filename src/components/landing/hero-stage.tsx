import type { CSSProperties } from 'react'

/**
 * HeroStage — the signature sequence, drawn in CSS.
 *
 * Seven signals (a person, a profile, a channel, an opportunity…) start
 * scattered across the hero, link up with the signals they relate to, then
 * travel into their rows in Relay's Today workspace. The top row resolves
 * into the one next move.
 *
 * Everything here is server-rendered. The base styles ARE the final state:
 * keyframes only describe how each element gets there, so reduced motion,
 * no-JS and crawlers all see the finished interface.
 *
 * Geometry is in container-width units (the frame is 100 units wide), so the
 * whole stage scales like a drawing. `d` is the desktop scatter, `m` the
 * mobile one: [x, y, rotation°, scale, opacity].
 */

type Scatter = [x: number, y: number, r: number, s: number, o: number]

interface Signal {
  kind: string
  label: string
  meta: string
  d: Scatter
  m: Scatter
}

const SIGNALS: Signal[] = [
  { kind: 'Person', label: 'Sarah Chen replied', meta: 'LinkedIn · 2m', d: [30, -25, -7, 1.04, 0.95], m: [10, -5, -6, 0.9, 0.95] },
  { kind: 'Opportunity', label: 'Platform rebuild: proposal due', meta: 'Upwork · today', d: [70, -13, 6, 0.8, 0.6], m: [38, 13, 7, 0.7, 0.6] },
  { kind: 'Profile', label: 'Full-stack profile matched', meta: 'Fit 86 · 3 reasons', d: [-36, -15, 4, 0.7, 0.4], m: [3, 33, 5, 0.8, 0.75] },
  { kind: 'Channel', label: 'Inbound: pricing question', meta: 'Email · 30m', d: [57, 21, -10, 0.94, 0.8], m: [28, 51, -9, 0.84, 0.7] },
  { kind: 'Person', label: 'Client 38: their move', meta: 'DM sent 1d · wait', d: [9, 41, 8, 0.76, 0.55], m: [12, 72, 8, 0.7, 0.55] },
  { kind: 'Team', label: 'Follow-up owned by Dana', meta: 'Due tomorrow', d: [80, 45, -4, 0.88, 0.7], m: [42, 90, -5, 0.74, 0.6] },
  { kind: 'Opportunity', label: 'TechVista: proposal waiting', meta: '2 days', d: [-30, 51, -9, 0.64, 0.4], m: [6, 104, -8, 0.66, 0.45] },
]

/** Which scattered signals belong together. Index pairs into SIGNALS. */
const LINKS: Array<[number, number, boolean]> = [
  [0, 2, true],
  [0, 3, true],
  [3, 1, false],
  [0, 4, false],
  [1, 5, false],
  [4, 6, false],
]

const RAIL = ['Today', 'Inbox', 'Leads', 'Jobs', 'Studio', 'Team', 'Reports']

function linkPath(a: Scatter, b: Scatter, i: number) {
  const [x1, y1] = a
  const [x2, y2] = b
  const mx = (x1 + x2) / 2
  const my = (y1 + y2) / 2
  // Bow each line a little, alternating sides, so the graph reads as drawn.
  const bow = (i % 2 === 0 ? 1 : -1) * 0.12
  const cx = mx - (y2 - y1) * bow
  const cy = my + (x2 - x1) * bow
  return `M${x1} ${y1} Q${cx.toFixed(2)} ${cy.toFixed(2)} ${x2} ${y2}`
}

function Links({ variant }: { variant: 'd' | 'm' }) {
  return (
    <svg
      className={`rx-stage__links rx-stage__links--${variant}`}
      viewBox={variant === 'd' ? '0 0 100 60' : '0 0 100 112'}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      {LINKS.map(([from, to, hot], i) => (
        <path
          key={`${from}-${to}`}
          d={linkPath(SIGNALS[from][variant], SIGNALS[to][variant], i)}
          pathLength={1}
          className={hot ? 'is-hot' : undefined}
          style={{ '--n': i } as CSSProperties}
        />
      ))}
    </svg>
  )
}

export function HeroStage() {
  return (
    <figure
      className="rx-stage"
      role="img"
      aria-label="Scattered signals from people, profiles, channels and opportunities connect and settle into Relay's Today workspace, where the first row becomes the next move: reply to Sarah Chen."
    >
      <div className="rx-stage__frame">
        <Links variant="d" />
        <Links variant="m" />

        <div className="rx-stage__chrome">
          <div className="rx-stage__bar">
            <span className="rx-stage__brand">Relay</span>
            <span className="rx-stage__crumb">Today</span>
            <span className="rx-stage__count">7 signals · 1 next move</span>
          </div>
          <ul className="rx-stage__rail">
            {RAIL.map((item, i) => (
              <li key={item} className={i === 0 ? 'is-active' : undefined}>
                {item}
              </li>
            ))}
          </ul>
          <p className="rx-stage__listhead">Queue</p>
        </div>

        {SIGNALS.map((signal, i) => (
          <div
            key={signal.label}
            className={`rx-sig${i === 0 ? ' rx-sig--next' : ''}`}
            style={
              {
                '--i': i,
                '--dhx': signal.d[0],
                '--dhy': signal.d[1],
                '--dr': `${signal.d[2]}deg`,
                '--ds': signal.d[3],
                '--do': signal.d[4],
                '--mhx': signal.m[0],
                '--mhy': signal.m[1],
                '--mr': `${signal.m[2]}deg`,
                '--ms': signal.m[3],
                '--mo': signal.m[4],
              } as CSSProperties
            }
          >
            <span className="rx-sig__label">{signal.label}</span>
            <span className="rx-sig__meta">{signal.meta}</span>
            <span className="rx-sig__kind">{signal.kind}</span>
          </div>
        ))}

        <div className="rx-stage__panel">
          <p className="rx-stage__paneltag">Do this next</p>
          <p className="rx-stage__paneltitle">Reply to Sarah Chen</p>
          <ul className="rx-stage__why">
            <li>Replied two minutes ago</li>
            <li>Asked how you structure engagements</li>
            <li>Fits your senior full-stack profile</li>
          </ul>
          <p className="rx-stage__draft">
            “We usually take ownership of a defined outcome, with one point of accountability from kickoff to delivery…”
          </p>
          <p className="rx-stage__panelfoot">
            <span className="rx-stage__go">Review draft</span>
            <span className="rx-stage__note">Prepared · waiting for you</span>
          </p>
        </div>
      </div>
    </figure>
  )
}
