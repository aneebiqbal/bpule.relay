/**
 * V4.9 Rep Home defect-closure contracts.
 *
 * The audit found four presentation defects on the Rep-facing workspace: the
 * rep-day state was never surfaced, a non-working day still read as a target
 * shortfall, a target-less day read as a red "not started", and a first DM was
 * labelled a reply. These pin the corrections at the source.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dayVerdict } from '@/components/rep/daily-jobs'

const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

describe('REP_HOME_DAY_OFF_IS_HONEST', () => {
  it('reads the configured business day and withholds target shortfall on a day off', () => {
    const home = read('src/components/v4/v4-rep-home.tsx')
    expect(home).toContain('data.isWorkingDay')
    expect(home).toContain("action.type !== 'TARGET'")
    expect(home).toContain('Numbers are not due today')
  })
})

describe('REP_HOME_INBOX_CTA', () => {
  it('labels a first DM from the task canonical CTA, never the reply default', () => {
    const home = read('src/components/v4/v4-rep-home.tsx')
    expect(home).toContain("task.kind === 'SEND_MESSAGE'")
    expect(home).toContain('inboxCtaById')
    expect(home).toContain('actionLabel(action, inboxCtaById)')
  })
})

describe('REP_DAY_STATUS_SURFACED', () => {
  it('the day control label is driven by the canonical rep-day state', () => {
    const control = read('src/components/coverage/rep-day-control.tsx')
    expect(control).toContain('repDayStateLabel')
    expect(control).toContain('repDay.state')
    expect(control).toContain('applicable')
  })
})

describe('DAY_VERDICT_NO_TARGET', () => {
  it('no assigned target is neutral, not a red not-started', () => {
    const verdict = dayVerdict(0, 0, true)
    expect(verdict.tone).toBe('none')
    expect(verdict.title).toBe('No numbers today')
    expect(verdict.detail.toLowerCase()).not.toContain('not done')
  })

  it('a real target still reports not started', () => {
    expect(dayVerdict(0, 3, true).tone).toBe('start')
  })

  it('a day off stays a day off', () => {
    expect(dayVerdict(0, 0, false).tone).toBe('off')
  })
})
