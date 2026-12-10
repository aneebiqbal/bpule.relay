# Relay V14 — release notes

Branch `feat/relay-v14` (from `origin/main` `f8aadb8f`). No new version number:
this is a correctness and evidence release.

## Why

A read-only audit of the live production database (740 messages, 513 leads, 97
Upwork jobs, 54 budget reservations) found the V13.4 identity fix working —
**0 sender-name greetings in 51 post-deploy sends** — but exposed further
confirmed defects in the same family: writers that bypass the canonical guard,
a guard that could corrupt a correct greeting, and a dishonest answer to a
prospect who asked about AI.

## Changes

**Identity integrity**
- `src/lib/identity/greeting.ts`: `stripNameFromGreeting` no longer deletes the
  first body word after a comma (`Hi Pieter, Great to connect` is preserved).
  `recipientFirstName` returns null for company/handle/email/ALL-CAPS stored
  names, so the guard omits the salutation instead of "correcting" a correct
  greeting into a wrong one.
- `src/lib/email/writer.ts`: canonical recipient resolution + guard on the
  generated body; the fallback no longer uses a raw `split(' ')[0]`.
- `src/app/api/upwork/jobs/[id]/reply/route.ts`: the reply runs
  `correctRecipientGreeting` against `job.clientName`.
- `src/lib/inbound/reply.ts`: the inbound system prompt carries the
  authenticity rule.

**Honesty**
- `src/lib/conversation/composer.ts`: `AUTHENTICITY_RULES` added to the system
  prompt (it existed but was never included), and `checkMessage` blocks a draft
  that denies AI when the client asked.

**Claim accuracy**
- `src/lib/relay/claim-grounding.ts`, `src/lib/relay/message-forge.ts`: a
  negated achievement ("I have not built X") is a disclaimer, not a claim.

**Reporting**
- `src/components/lead-workspace-simple.tsx`: the button that posts
  `meeting_booked` is labelled **Meeting**, not Won.
- `src/lib/ai/brief.ts`: `mode` reports the mode actually used for the product
  gate, so an explicit commercial request is not labelled personal.

**Draft normalization**
- `src/lib/ai/draft.ts`: the salutation no longer lowercases the pronoun "I".

## Tests

`tests/v14-honesty-and-identity.test.ts` (new) pins the company-name passthrough,
the comma-terminated greeting, the AI-denial block, the honest answer, the
negation filter and the pronoun casing. Existing identity/composer/claim suites
re-run green.

## Evidence

- `docs/RELAY_V14_PRODUCTION_AUDIT.md` — population, funnel, defects, examples.
- `audit-reports/v14/{identity-integrity,communication-effectiveness,upwork-product,usability-learning}.md`
  — agent findings with file:line evidence and remaining risks.

## Not done (needs an owner)

- Apply the 5 contaminated style cards (`v134-identity-remediation.mjs --apply`).
- PITR enablement (requires a PostgreSQL restart window) and offsite target.
- Eval-cron organization attribution.
- Deterministic fallback for Upwork extraction when structured output fails.
- Browser/mobile acceptance pass.
