/**
 * BUG-52 — valid technical prospects were rejected as login screens.
 *
 * The classifier checked UI-fragment vocabulary BEFORE any prospect evidence,
 * so a job post about "login, email verification and password reset flows" (or
 * one about rebuilding the "header, footer and submit flows") was classified
 * IRRELEVANT. The Analyzer precheck hard-fails on that, so no AI ever ran.
 */
import { describe, expect, it } from 'vitest'
import { classifyInput, evaluateProspectQualification } from '@/lib/prospect/qualification-gate'

const AUTH_JOB = `Acme Health is hiring a Senior Backend Engineer.
You will implement login, email verification, and password reset flows.
Experience with Node.js, PostgreSQL, and AWS is required.
Please submit your application.`

const UI_JOB = 'We need a frontend engineer to rebuild our header, footer, and submit flows in React.'

const LOGIN_SCREEN = 'Sign in\nEmail\nPassword\nForgot password\nLog in to your account'

describe('BUG-52 technical prospect classification', () => {
  it('does not reject a technical job post about auth work as a login screen', () => {
    expect(classifyInput(AUTH_JOB).classification).not.toBe('IRRELEVANT')
  })

  it('does not reject a technical job post about UI work as navigation chrome', () => {
    expect(classifyInput(UI_JOB).classification).not.toBe('IRRELEVANT')
  })

  it('still rejects a real login screen, which carries no prospect markers', () => {
    expect(classifyInput(LOGIN_SCREEN).classification).toBe('IRRELEVANT')
  })

  it('does not hard-fail the technical paste before extraction', () => {
    const result = evaluateProspectQualification({
      rawText: AUTH_JOB,
      extracted: {
        name: 'Acme Health',
        title: 'Senior Backend Engineer',
        company: 'Acme Health',
        signalEvidence: AUTH_JOB,
        extractionConfidence: 80,
        tags: ['node', 'postgresql'],
      },
    })
    expect(result.inputHardFail).toBe(false)
  })
})
