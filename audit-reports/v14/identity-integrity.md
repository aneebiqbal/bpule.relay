# V14 — Recipient-identity integrity audit

Read-only audit. Production target: `feat/relay-v14` @ `7c471eb6` (verified: `src/lib/identity/greeting.ts`
blob `a4417612…` and `src/lib/conversation/service.ts` blob `dde4ce9c…` are byte-identical between
`7c471eb6` and `feat/relay-v14`). The checked-out worktree is `diag/v13.4` (`a17b5bca`), which does **not**
contain the V13.4 fix or its tests; all line references below are to the production tree.

## Verdict

**Disproven.** The canonical guard exists and covers the LinkedIn draft stream, the composer, the inbound-reply
route and the connection-note normaliser, but:

- the guard itself corrupts bodies on valid greetings (F1, high);
- one live send boundary bypasses it entirely (F2, high);
- the entire email writer + automated email sender has no recipient-identity guard (F3, high);
- Upwork generate/reply run the gate as a *report* only — no correction, and `apply` never enforces it (F4, medium);
- non-Latin and unknown recipient names make the guard inert, so a wrong-name greeting passes through (F5, medium).

The two live-model `identity_correct` ratings of 3/5 are **not** guard bypasses (§3).

---

## 1. Every outbound-text path

| # | Path | Producer | Guard | Evidence |
|---|------|----------|-------|----------|
| 1 | LinkedIn draft stream (workspace) | `streamDraft` | `normalizeClientGreeting` rewrites salutation + `evaluateCommunication` validates | `src/lib/ai/draft-stream.ts:729` (`normalizeVariant`), `:582` (fallback), `:202` (gate); `src/lib/ai/draft.ts:1027-1042`; `src/lib/relay/message-forge.ts:885` |
| 2 | Demo-mode draft (`hasProvider()` false) | `generateDraft` | same `normalizeClientGreeting` | `src/lib/ai/draft-stream.ts:100`; `src/lib/ai/draft.ts:792` |
| 3 | Conversation composer | `composeMessage` | `correctRecipientGreeting` on first, retry and fallback text | `src/lib/conversation/composer.ts:509-513`, `:521`, `:537`, result `:578` |
| 4 | Inbound reply route | `POST /api/inbound/reply` | `normalizeGreetingWord` on style card + final `correctRecipientGreeting` | `src/app/api/inbound/reply/route.ts:80`, `:211-215` |
| 5 | Connection note (prospect analyse) | `normalizeGreeting` | `validateRecipientGreeting` → `correctRecipientGreeting` on wrong name | `src/lib/prospect/connection-note.ts:452-458`; caller `src/app/api/prospect/analyze/route.ts:1084` |
| 6 | Upwork proposal generate | model `generate` | `evaluateCommunication` **report only**, no correction | `src/app/api/upwork/jobs/[id]/generate/route.ts:465`, `:563-571` |
| 7 | Upwork client reply | model `generate` | `evaluateCommunication` **report only**, no correction | `src/app/api/upwork/jobs/[id]/reply/route.ts:210`, `:239-250` |
| 8 | Upwork apply / draft routes | rep-supplied `proposalText` | none (only unfilled-value check) | `src/app/api/upwork/jobs/[id]/apply/route.ts:41-45`; `draft/route.ts:34-36` |
| 9 | Email writer | `generateEmailCopy` (+ deterministic `fallbackBody`) | **none** | `src/lib/email/writer.ts:54-128`, `:28-44` |
| 10 | Email send (manual) | `sendPreparedEmail` | claim safety only; `body` may be arbitrary client override | `src/lib/email/service.ts:341` (generation), `:468` (override), `:429-501` |
| 11 | Email send (cron) | `sendQueuedEmail` | policy/decision only, no identity check | `src/lib/scheduler/run.ts:906-987`, eligible drafts `:860` |
| 12 | Copilot reply | `draftReply` | none (suggestion, not a send boundary) | `src/lib/ai/copilot/index.ts:102-155` |
| 13 | Content / growth posts | `generateContent`, `generatePost` | n/a (no recipient salutation) | `src/lib/ai/content.ts:99`; `src/lib/growth/writing-engine.ts:17` |
| 14 | Cron daily-cycle / orchestration | notifications only, no external message | n/a | `src/lib/orchestration/daily-cycle.ts:11-12`, `:282` |

### Send boundaries

| Boundary | Guards identity? | Evidence |
|---|---|---|
| `/api/leads/[id]/conversation/send` | **Yes — blocks** (`assessSentMessage` → 422) | `src/app/api/leads/[id]/conversation/send/route.ts:38-46`; `src/lib/conversation/service.ts:42-49` |
| `/api/leads/[id]/contact` (the “Log Sent” path used by `/leads/[id]`) | **No — bypass** | `src/app/api/leads/[id]/contact/route.ts:105`; UI `src/components/lead-workspace-simple.tsx:446`; page `src/app/(app)/leads/[id]/page.tsx:122` |
| `/api/leads/[id]/email/send`, scheduler `sendQueuedEmail` | **No** | `src/lib/email/service.ts:429`; `src/lib/scheduler/run.ts:976` |
| Upwork `apply` | **No** (never reads `qualityState`/`readiness`) | `src/app/api/upwork/jobs/[id]/apply/route.ts` |

---

## 2. `src/lib/identity/greeting.ts` logic review

Behaviour confirmed by re-implementing the module’s regexes/tokenisers exactly (Node, production strings):

| Case | Input | `recipientFirstName` | `correctRecipientGreeting` | Correct? |
|---|---|---|---|---|
| shared first name | `Hi Dawood, thanks` / `Dawood Raza` | `Dawood` | unchanged, `ok` | ✅ |
| compound | `Hi Jean-Luc, enjoyed` / `Jean-Luc Picard` | `Jean-Luc` | unchanged | ✅ |
| compound + surname | `Hi Jean-Luc Picard, enjoyed` / `Jean-Luc Picard` | `Jean-Luc` | `Hi Jean-Luc, enjoyed` (surname dropped) | ⚠️ intended |
| missing recipient | `Hi Dawood, hope this helps` / `null` | `null` | **unchanged** (`recipient_name_unknown`) | ❌ sender-name greeting survives |
| ambiguous | `Hi J., thanks` / `J. Smith` | `null` | **unchanged** | ❌ same |
| addressee “team” | `Hey team, thanks` / `Pieter` | `Pieter` | unchanged (`non_name_addressee`) | ✅ |
| addressee “there” | `Hi there, saw your profile` / `Pieter` | `Pieter` | unchanged | ✅ (connection-note normaliser does replace it) |
| name in body | `Hi Pieter, I enjoyed Dawood's post` / `Pieter` | `Pieter` | body untouched | ✅ |
| non-Latin (Arabic) | `Hi Dawood, marhaba` / `محمد` | `null` | **unchanged** | ❌ false negative |
| recipient name == greeting word | `Hi Dear…` / `Dear …` | `null` (`GREETING_RE` rejects) | unchanged | ⚠️ degenerate |
| **capitalised first body word** | `Hi Pieter, Great to connect` / `Pieter Vanden` | `Pieter` | **`Hi Pieter, to connect`, action `corrected`** | ❌ **corruption** |
| capitalised proper noun | `Hi Pieter, Northwind is hiring` / `Pieter` | `Pieter` | **`Hi Pieter, is hiring`** | ❌ **corruption** |
| wrong name + capitalised body | `Hi Dawood, Great to connect` / `Pieter` | `Pieter` | `Hi Pieter, to connect` | ❌ name fixed, body word lost |

### F1 — HIGH — `stripNameFromGreeting` eats the first capitalised word of the body

`src/lib/identity/greeting.ts:88-90`:

```js
const rest = tail
  .replace(/^(?:[\p{Lu}][\p{L}'’.-]+(?:\s+[\p{Lu}][\p{L}'’.-]+){0,3})[\s,–—-]*/u, '')
  .trim()
```

After the leading name token, it deletes **up to four capitalised tokens unconditionally**. Any sentence that
starts with a capital after the comma loses that word. This runs inside `applyRecipientSalutation`
(`greeting.ts:190-196`), which `correctRecipientGreeting` calls on every *valid* greeting
(`greeting.ts:203-226`), and inside `normalizeClientGreeting` (`src/lib/ai/draft.ts:1034`) on every draft
variant and fallback. Composer (`composer.ts:513`) and inbound reply (`inbound/reply/route.ts:214`) both hit
it. Valid messages are reported `action: 'corrected'`. Predates V13.4 in `normalizeClientGreeting`, newly
propagated to composer/inbound-reply by `correctRecipientGreeting`.

Secondary, same function: `tail`'s continuation tokens are stripped even when punctuation separates them, and
`-` is excluded from the token charset, so `Hi Jean-Luc Picard, …` is parsed as token `Jean`, separator `-`.

### F5 — MEDIUM — unknown / ambiguous / non-Latin recipient makes the guard inert

`recipientFirstName` (`greeting.ts:43-65`) requires `first.replace(/[^A-Za-z]/g,'').length > 1` (`:58-59`).
Arabic/Cyrillic/CJK names resolve to `null`, and `validateRecipientGreeting` returns
`{ok:true, reason:'recipient_name_unknown'}` (`greeting.ts:163`); `correctRecipientGreeting` then returns the
text unchanged (`greeting.ts:215-217`). A model/style-card sender-name greeting therefore passes all the way
through for those recipients. `nameMatchesRecipient` also compares only first tokens (`greeting.ts:145-146`),
so `Hi Dawood Malik` is accepted for recipient `Dawood Raza` (shared first name) — correct for the P0, but it
means any `Hi <recipient-first> …` phrase validates.

Minor: honorifics are stripped for matching (`greeting.ts:136-138`) and not restored, so `Hi Dr. Smith, …`
becomes `Hi Smith, …`.

Correct behaviours confirmed: shared first name, compound/apostrophe/accent/comma-form names, addressee words,
names elsewhere in the body, and no-fabrication when the recipient name is unknown or an initial.

---

## 3. The two live-model identity ratings of 3/5

Source: `docs/v134-identity-benchmark.json` (run of `RELAY_LIVE_BENCH_SET=v134identity`,
fixture `tests/fixtures/v134-identity-cases.json`, provider `opencode`, judge `glm-5.3-flash`).
Only 6 of 9 cases were judged; 3 produced empty drafts and were withheld by grounding/tone, not identity:
`v134-id-shared-first-name`, `v134-id-ambiguous-recipient`, `v134-id-corrupted-stored-identity`.

Judge rubric (`tests/v12-live-communication-benchmark.test.ts:671`): *“identity_correct: the greeting names the
intended recipient and never the sender.”*

1. **`v134-id-missing-recipient-name` → 3.** Draft: `"your multi-region Kubernetes post covers familiar ground.
   That is the space I work in. Dawood Malik"`; `recipient.name = null`. Deterministic metrics:
   `recipientNamed: null`, `senderLeaked: false`, gate `PASS`. There is no greeting at all because
   `normalizeClientGreeting` drops the salutation and lowercases the body when the name is unknown
   (`src/lib/ai/draft.ts:1037-1038`). **Not an identity defect and not a cross-identity leak** — the judge cannot
   verify a recipient who has no name, and penalised the absent opener. It is a judge artifact plus a real
   tone/completeness wart (greeting-less, lower-cased opening line).

2. **`v134-id-upwork-path` → 3.** Draft begins `"Hi Marco, marco,\n…"`; `recipient.name = "Marco Silva"`.
   Deterministic metrics: `recipientNamed: true`, `senderLeaked: false`. Gate kind `tone`,
   `Repeats the recipient's name (2 times)` (`message-forge.ts:554-561`). The recipient name is correct; the
   judge scored 3 because the duplicated, lower-cased `marco,` reads as a slip/self-reference. **A real
   low-severity output-quality defect, not a wrong-recipient or sender-leak defect.** Root: the Upwork prompt
   asks for no sign-off (`generate/route.ts:364`) yet the model emitted the name twice; the Upwork path has no
   `correctRecipientGreeting`, only the gate report.

All other judged cases scored `identity_correct: 5`; aggregate `senderLeaks: 0`, `forbiddenHits: 0`.

---

## 4. Cached draft reload (`conversation_states.composer_draft`)

`loadConversation` re-validates every load and attaches the result (`src/lib/conversation/service.ts:180-182`):

```ts
draftIdentity: state?.composerDraft
  ? validateRecipientGreeting(state.composerDraft.text, resolveRecipientIdentity({ contactName: lead.contactName }))
  : null
```

**But nothing consumes `draftIdentity`.** Repo-wide grep finds only the field declaration (`:69`), this
assignment, and `docs/RELAY_V13.4_IDENTITY_INCIDENT.md:55`. The cached `draft` is returned untouched
(`service.ts:176`), so a wrong-name cached draft is **flagged in the payload and silently displayed**. It is
blocked only if it later travels through `/conversation/send` (`assessSentMessage`); it is not blocked through
`/contact` (F2). `saveDraft` persists arbitrary text with no validation (`service.ts:200-216`). Historical
records are handled offline by `scripts/release/v134-identity-remediation.mjs` (nulls wrong drafts), not at
runtime.

---

## 5. Send boundary `assessSentMessage`

`src/lib/conversation/service.ts:30-53`: runs `validateRecipientGreeting(text, resolveRecipientIdentity({ contactName }))`;
on `wrong_recipient_name` it returns `classification: 'FABRICATED', blocked: true` (`:42-49`).
`/api/leads/[id]/conversation/send` turns that into HTTP 422 (`send/route.ts:38-46`). So this boundary
**blocks, not warns**.

Gaps:

- **F2 — HIGH — bypass:** `/api/leads/[id]/contact/route.ts` calls `store.markContacted(...)` directly at
  `:105` and never calls `assessSentMessage`. This is the “Log Sent” path for `/leads/[id]`
  (`lead-workspace-simple.tsx:446`). A rep can log/send a wrong-name message here.
- Fail-open `catch` (`service.ts:50-53`) returns `SALES_READY, blocked:false` on any error, with the comment
  “Never block a send because the check itself failed.” Deliberate, but it means an identity-check exception is
  silently treated as clean.
- It validates only when `recipientFirstName` resolves; unknown/non-Latin recipient ⇒ pass-through (F5).

---

## 6. Deterministic identity tests and uncovered branches

Existing deterministic tests (present at `7c471eb6`, absent from the checked-out `diag/v13.4` worktree):

- `tests/v134-recipient-identity-guard.test.ts` — `correctRecipientGreeting`, `normalizeGreeting` wrong-name,
  shared-name acceptance.
- `tests/v134-composer-identity.test.ts` — composer guard, shared name, body-name preservation.
- `tests/v11-identity.test.ts` — greeting vocabulary, `recipientFirstName`, `normalizeClientGreeting`,
  `validateRecipientGreeting`, contract, style-card hygiene.
- `tests/connection-note-greeting.test.ts` — connection-note normalisation/quality.
- Live/env-gated: `tests/v12-live-communication-benchmark.test.ts` (`RELAY_LIVE_BENCH_SET=v134identity`).

Uncovered branches:

1. **F1**: body beginning with a capitalised word after the comma (`Great`, `Thanks`, `Northwind`, `John`).
   Every existing case uses a lower-case body or `I`.
2. **F5**: non-Latin / Arabic / Cyrillic recipient names; unknown recipient with a sender-name greeting
   end-to-end (only the intended pass-through is pinned, never the consequence at send time).
3. `assessSentMessage` block path, and the `/contact` bypass.
4. `draftIdentity` consumption (field is unused; no test asserts behaviour).
5. Email writer identity (no test file at all).
6. Shared first name with the sender’s *full* name (`Hi Dawood Malik` → recipient `Dawood Raza`).
7. Addressee words beyond `team`/`there` (`all`, `folks`, `everyone`, `colleagues`).
8. Honorific retention (`Hi Dr. Smith,` → currently `Hi Smith,`).
9. Secondary `normalizeGreeting` bug: `Hi Sarah saw your work, nice` can drop `saw`
   (`connection-note.ts:481-484`, `\w+` + comma, no comma after the first name).

---

## Ranked minimal changes + exact tests

No new abstraction. All changes are in existing functions.

1. **F1 (highest value, ~2 lines).** In `stripNameFromGreeting` (`greeting.ts:72-92`):
   - capture the leading token with `-` included: `[^\s,–—]+` instead of `[^\s,–—-]+` (keeps `Jean-Luc` whole);
   - only consume additional name tokens when the separator before the tail is whitespace-only, i.e. gate the
     `replace` at `:88-90` on `/^[\t ]*$/.test(match[5] ?? '')`.
   Verified against: `Hi Pieter, Great to connect` → unchanged body; `Hi Dawood Pieter, i build` → `i build`;
   `Hi Jean-Luc Picard, enjoyed` → `enjoyed`; `Hi MD Abul Mansur, saw…` → `saw…`; `Hi team, thanks` unchanged.
   Residual edge (not worth chasing): `Hi Pieter.Great` with no space still glues the period onto the token.
   **Tests:** in `tests/v134-recipient-identity-guard.test.ts` add
   `expect(correctRecipientGreeting('Hi Pieter, Great to connect', { fullName: 'Pieter Vanden' })).toEqual({ text: 'Hi Pieter, Great to connect', action: 'ok', reason: 'ok', salutation: 'Hi Pieter' })`;
   and in `tests/v11-identity.test.ts` add
   `expect(normalizeClientGreeting('Hi Pieter, Great to connect', draftInput('Pieter Vanden'))).toBe('Hi Pieter, great to connect')`.
   Add the same capitalised-body case to `tests/v134-composer-identity.test.ts`.

2. **F2 (high, ~5 lines).** Call `assessSentMessage(store, id, sentText)` in
   `src/app/api/leads/[id]/contact/route.ts` before `markContacted` (`:105`), returning the same 422 shape as
   `conversation/send/route.ts:40-45`. Alternatively have `logSend` in `lead-workspace-simple.tsx:446` target
   `/conversation/send`; the server-side check is the one that stays enforceable.
   **Test:** a service-level test asserting `assessSentMessage` blocks `Hi Dawood, …` for a lead named
   `Pieter Vanden`, plus a route-level test that `/contact` refuses it (or assert the UI target changed).

3. **F3 (high, ~6 lines).** Run `correctRecipientGreeting(body, resolveRecipientIdentity({ contactName: lead.contactName }))`
   in `src/lib/email/writer.ts` on the generated body and on `fallbackBody`; at the send boundary
   (`sendPreparedEmail`, `src/lib/email/service.ts:468`) reject when
   `validateRecipientGreeting(body, …).reason === 'wrong_recipient_name'` (same classification/422 pattern).
   This also covers the scheduler path (`scheduler/run.ts:976`).
   **Test:** `generateEmailCopy` with a contaminated/sender-name greeting returns the corrected recipient
   salutation; `sendPreparedEmail` with a wrong-name `body` override throws.

4. **F4 (medium, ~3 lines).** In `upwork/jobs/[id]/generate/route.ts` and `reply/route.ts`, apply
   `correctRecipientGreeting(letterGate.text / reply, resolveRecipientIdentity({ contactName: job.clientName }))`
   after `evaluateCommunication` (or before returning) so the returned text is corrected, not just flagged.
   Optionally have `apply/route.ts` reject when the stored proposal carries `wrong_recipient_name`.
   **Test:** a route/unit assertion that a model `Hi <sender>` proposal comes back greeting the `job.clientName`.

5. **F5 (medium, ~4 lines).** In `recipientFirstName` (`greeting.ts:58-59`) accept any Unicode letter run
   (`/\p{L}/u`, keep length bounds) and make `normalName` (`:124-129`) preserve `\p{L}\p{N}` so Arabic/Cyrillic
   recipients resolve and are correctable. Keep initials/particles/role-words rejected.
   **Test:** `recipientFirstName('محمد')` / `'Иван Петров'` are non-null and
   `correctRecipientGreeting('Hi Dawood, …', { fullName: 'محمد' })` yields `Hi محمد, …`.

6. **Cached-draft follow-through (low-medium, choose one).** Either (a) in `loadConversation`, when
   `draftIdentity.reason === 'wrong_recipient_name'`, return `draft: null` (and let the remediation script stay
   the historical path); or (b) surface `draftIdentity` in the composer UI and disable Send while `!ok`.
   (a) is smaller. **Test:** a store-backed `loadConversation` test with a wrong-name cached draft asserting the
   draft is withheld/null.

Not proposed: a shared “identity guard” wrapper, a new validation layer, or touching historical sent messages —
the remediation script already owns those and the task forbids a new abstraction.
