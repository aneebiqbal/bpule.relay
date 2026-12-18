'use client'

import { useEffect, useRef, useState } from 'react'

/**
 * ExecutionDemo — the human review step, playable.
 *
 * Relay has prepared a reply. The visitor can reshape it and is the only one
 * who can approve it. Relay drafts; the person sends. It is an illustration: nothing leaves the page, and the
 * caption says so.
 */

type Variant = 'base' | 'shorter' | 'formal' | 'proof'

interface Draft {
  label: string
  /** Text split around the one claim Relay grounded in evidence. */
  before: string
  claim: string
  after: string
  source: string
}

const DRAFTS: Record<Variant, Draft> = {
  base: {
    label: 'Original',
    before: 'Thanks, Sarah. We usually take ownership of a defined software outcome rather than adding another team for you to manage. That means ',
    claim: 'one point of accountability from kickoff to delivery',
    after: '. Happy to walk you through what that looked like on a similar rebuild.',
    source: 'On file: delivery record in your proof library',
  },
  shorter: {
    label: 'Shorter',
    before: 'Thanks, Sarah. We own a defined outcome, with ',
    claim: 'one point of accountability from kickoff to delivery',
    after: '. Want to see how that worked on a similar rebuild?',
    source: 'On file: delivery record in your proof library',
  },
  formal: {
    label: 'More formal',
    before: 'Thank you for the reply, Sarah. Our engagements are structured around a defined software outcome, with ',
    claim: 'a single point of accountability from kickoff through delivery',
    after: '. I would be glad to walk you through a comparable rebuild at your convenience.',
    source: 'On file: delivery record in your proof library',
  },
  proof: {
    label: 'Add proof',
    before: 'Thanks, Sarah. We take ownership of a defined software outcome, with one point of accountability throughout. Most recently we ',
    claim: 'rebuilt a platform for a product team in your sector',
    after: ', and I can share how that engagement was structured week by week.',
    source: 'On file: case study in your proof library',
  },
}

const CHIPS: Variant[] = ['shorter', 'formal', 'proof']

export function ExecutionDemo() {
  const [variant, setVariant] = useState<Variant>('base')
  const [sent, setSent] = useState(false)
  const resetRef = useRef<HTMLButtonElement | null>(null)
  const sendRef = useRef<HTMLButtonElement | null>(null)
  const interacted = useRef(false)

  // Keep keyboard focus on the control that replaces the one just used.
  useEffect(() => {
    if (!interacted.current) return
    if (sent) resetRef.current?.focus()
    else sendRef.current?.focus()
  }, [sent])

  const draft = DRAFTS[variant]

  return (
    <div className="rx-exec" data-sent={sent} data-rx-reveal>
      <div className="rx-exec__head">
        <span className="rx-exec__tag">Prepared by Relay</span>
        <span className="rx-exec__to">Reply to Sarah Chen · LinkedIn</span>
      </div>

      <ol className="rx-exec__track" aria-label="How this reply was prepared">
        {['Signal read', 'Proof matched', 'Draft written', 'Your approval', 'Outcome logged'].map((step, i) => (
          <li key={step} data-done={i < 3 || sent} data-current={!sent && i === 3}>
            <span>{step}</span>
          </li>
        ))}
      </ol>

      <p className="rx-exec__draft" aria-live="polite">
        {draft.before}
        <mark className="rx-exec__claim">{draft.claim}</mark>
        {draft.after}
      </p>
      <p className="rx-exec__source">{draft.source}</p>

      <div className="rx-exec__chips" role="group" aria-label="Reshape the draft">
        {CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            className="rx-exec__chip"
            aria-pressed={variant === chip}
            disabled={sent}
            onClick={() => setVariant(variant === chip ? 'base' : chip)}
          >
            {DRAFTS[chip].label}
          </button>
        ))}
      </div>

      <div className="rx-exec__foot">
        {sent ? (
          <>
            <p className="rx-exec__status" role="status">
              <span className="rx-exec__statusdot" aria-hidden="true" />
              Approved by you. You send it; Relay logs the outcome.
            </p>
            <button
              ref={resetRef}
              type="button"
              className="rx-exec__reset"
              onClick={() => {
                interacted.current = true
                setSent(false)
                setVariant('base')
              }}
            >
              Replay
            </button>
          </>
        ) : (
          <>
            <button
              ref={sendRef}
              type="button"
              className="rx-exec__send"
              onClick={() => {
                interacted.current = true
                setSent(true)
              }}
            >
              Approve this draft
            </button>
            <p className="rx-exec__wait">Waiting for a person. Relay never sends for you.</p>
          </>
        )}
      </div>

      <p className="rx-exec__caption">Interactive example. Nothing is sent from this page.</p>
    </div>
  )
}
