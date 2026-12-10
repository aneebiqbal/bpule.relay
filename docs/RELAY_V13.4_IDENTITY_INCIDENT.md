# Relay V13.4 — Recipient identity incident (P0)

Status: **contained in the generation path; historical records accounted for.**
Release baseline: `f4d99c0fc4b06f70449ede95d9cd12a0e560dc20`.
Fix commit: `0347a941` (V13.4).

## Root cause

A style card stored the **sender's** first name as its greeting (`"Hi Dawood"`).
Every writer prepended that greeting to the recipient, producing
`"Hi Dawood Pieter, …"` for a recipient named Pieter. The canonical fix landed in
`1ff98391` (2026-12-09): a greeting is a bare word, and the recipient first name
comes only from the recipient identity. That fix is deployed in `f4d99c0f`
(2026-12-10 12:39 UTC).

## Production evidence (read-only, 2026-12-10)

Classification of `messages` (outbound, all sent) by greeting token vs recipient
and sender first name:

| Set | Count |
|---|---|
| Outbound messages | 661 |
| Greeting names a person | 322 |
| Greeting matches recipient | 107 |
| **Greeting matches sender only** | **208** |
| Other name | 7 |
| `original_draft` with sender-only greeting | 226 |

By type (`original_draft`): connection 163, dm 54, reply 9.
By sender: Dawood 205, Ahmad 2, Madiha 1.
By week: 2026-11-30 → 54; 2026-12-07 → 172. No post-deploy (≥12:39 UTC) sends
carry the defect; the last pre-deploy send was 12:38 UTC.

Stored contamination still live: **5 `voice_profiles.style_card.greeting` rows**
(`Hi Ali`, `Hi Madiha`, `Hi Ahmad`, `Hi Hassan`, `Hi Dawood`). The current code
normalizes these at injection, so they are neutralized; the stored values remain
and are repaired by the remediation tool.

`communication_preferences`: 0 rows. `conversation_states.composer_draft` wrong
greetings: 0. `upwork_messages`: 0 rows.

## Fix (canonical authority)

`src/lib/identity/greeting.ts` → `correctRecipientGreeting()` is the single
guard. It corrects a wrong recipient name once from recipient identity, keeps a
shared first name valid, keeps addressee words, and never rewrites a name in the
body. Wired into:

- `streamDraft` (lead workspace / connection notes) — `normalizeClientGreeting`
- `composeMessage` (conversation composer, the second live writer)
- `inbound/reply` route (also stopped injecting the raw style-card greeting)
- `connection-note` `normalizeGreeting` wrong-name path
- send boundary: `assessSentMessage` blocks a wrong recipient greeting
- cached drafts: `loadConversation` re-validates and returns `draftIdentity`

## Live-model identity benchmark (real provider)

Fixture `tests/fixtures/v134-identity-cases.json`, 9 cases, real `streamDraft`
path. Provider: `opencode`; judge: `opencode/glm-5.3-flash`; cost $0.0037.

| Result | Value |
|---|---|
| Sender-name greeting leaks | **0** |
| Forbidden phrase hits | 0 |
| Recipient named (non-empty drafts) | 5/5 |
| Judge `identity_correct` | 5, 5, 5, 3, 3, 5 |

Cases cover different names, shared first name, contaminated style card,
compound name, missing name, ambiguous name, corrupted stored identity, Upwork
path and reply thread. Three cases were withheld by the grounding/tone gate
(not an identity failure). Deterministic guard + composer tests:
`tests/v134-recipient-identity-guard.test.ts`, `tests/v134-composer-identity.test.ts`.

## Historical remediation

`scripts/release/v134-identity-remediation.mjs` (dry-run / `--apply` / `--rollback`):

- dry-run: 5 contaminated style cards; 0 wrong cached drafts; 208 sent messages
  with a wrong greeting (reported only — **never rewritten**); 0 preferences.
- apply: repairs style-card greetings to the bare word with an audit row
  (`relay_identity_remediation_audit`) and invalidates wrong cached drafts.
- rollback: restores from the audit table.

**No live data repair was applied.** Run with `--apply` only on owner authorization.
Sent messages are preserved exactly; nothing is resent.

## Known limitation

If the stored recipient identity itself is contaminated (a lead whose
`contact_name` is the sender's name), the guard cannot detect it from the message
alone. That case is flagged for review, not silently approved.
