'use client'

import { useRef, useState, type KeyboardEvent } from 'react'

/**
 * SignalReader — pick a raw signal, see what Relay connects it to.
 *
 * A tablist on the left (the signal as it arrives) and the reading on the
 * right (who, what happened, why it matters, whose move, next move). Every
 * reading is server-rendered and stays in the DOM; the inactive ones are
 * only visually hidden, so the content is crawlable and nothing shifts.
 */

interface Reading {
  id: string
  source: string
  signal: string
  who: string
  happened: string
  why: string
  owner: string
  next: string
  nextNote: string
}

const READINGS: Reading[] = [
  {
    id: 'reply',
    source: 'LinkedIn',
    signal: 'Sarah Chen replied',
    who: 'VP Engineering at a company that matches your senior full-stack profile.',
    happened: 'She asked how you normally structure an engagement. That is a question about process, not price.',
    why: 'A warm reply is the most valuable thing in the pipeline, and it cools by the hour.',
    owner: 'Yours. You started this conversation.',
    next: 'Reply with relevant proof',
    nextNote: 'A draft is prepared in your voice.',
  },
  {
    id: 'job',
    source: 'Upwork',
    signal: 'New job posted',
    who: 'A client looking for a platform rebuild, posted an hour ago.',
    happened: 'Relay matched the job against every profile on the team and scored the fit.',
    why: 'It fits one profile for three stated reasons. The other profiles are a stretch, and Relay says so.',
    owner: 'The owner of the matched profile.',
    next: 'Prepare the proposal',
    nextNote: 'Evidence from past work is already attached.',
  },
  {
    id: 'silence',
    source: 'Email',
    signal: 'No reply in five days',
    who: 'TechVista, with a proposal sent and read.',
    happened: 'Nothing. The thread went quiet after the proposal.',
    why: 'Silence is a signal too. The follow-up is due, and it has not been sent.',
    owner: 'Dana. She sent the proposal.',
    next: 'Send the follow-up',
    nextNote: 'It appears in Dana’s queue, not everyone’s.',
  },
  {
    id: 'wait',
    source: 'LinkedIn',
    signal: 'DM sent yesterday',
    who: 'Client 38, a prospect you messaged first.',
    happened: 'You sent a message. He has not answered yet.',
    why: 'Messaging again today would cost you the conversation.',
    owner: 'His. The next move is not yours to make.',
    next: 'Wait',
    nextNote: 'Relay holds it and brings it back when it is time.',
  },
]

export function SignalReader() {
  const [active, setActive] = useState(0)
  const tabs = useRef<Array<HTMLButtonElement | null>>([])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === 'ArrowDown' || event.key === 'ArrowRight'
        ? 1
        : event.key === 'ArrowUp' || event.key === 'ArrowLeft'
          ? -1
          : 0
    if (!step) return
    event.preventDefault()
    const next = (active + step + READINGS.length) % READINGS.length
    setActive(next)
    tabs.current[next]?.focus()
  }

  return (
    <div className="rx-reader" data-rx-reveal>
      <div
        className="rx-reader__tabs"
        role="tablist"
        aria-label="Signals as they arrive"
        aria-orientation="vertical"
        onKeyDown={onKeyDown}
      >
        {READINGS.map((reading, i) => (
          <button
            key={reading.id}
            ref={(el) => {
              tabs.current[i] = el
            }}
            type="button"
            role="tab"
            id={`rx-tab-${reading.id}`}
            aria-selected={active === i}
            aria-controls={`rx-panel-${reading.id}`}
            tabIndex={active === i ? 0 : -1}
            className="rx-reader__tab"
            onClick={() => setActive(i)}
            onMouseEnter={() => setActive(i)}
            data-rx-item
          >
            <span className="rx-reader__source">{reading.source}</span>
            <span className="rx-reader__signal">{reading.signal}</span>
          </button>
        ))}
      </div>

      <div className="rx-reader__panels">
        {READINGS.map((reading, i) => (
          <div
            key={reading.id}
            role="tabpanel"
            id={`rx-panel-${reading.id}`}
            aria-labelledby={`rx-tab-${reading.id}`}
            className="rx-reader__panel"
            data-active={active === i}
            inert={active !== i}
          >
            <dl className="rx-reader__dl">
              <div>
                <dt>Who</dt>
                <dd>{reading.who}</dd>
              </div>
              <div>
                <dt>What happened</dt>
                <dd>{reading.happened}</dd>
              </div>
              <div>
                <dt>Why it matters</dt>
                <dd>{reading.why}</dd>
              </div>
              <div>
                <dt>Whose move</dt>
                <dd>{reading.owner}</dd>
              </div>
            </dl>
            <p className="rx-reader__next">
              <span className="rx-reader__nexttag">Next move</span>
              <span className="rx-reader__nexttitle">{reading.next}</span>
              <span className="rx-reader__nextnote">{reading.nextNote}</span>
            </p>
          </div>
        ))}
      </div>
    </div>
  )
}
