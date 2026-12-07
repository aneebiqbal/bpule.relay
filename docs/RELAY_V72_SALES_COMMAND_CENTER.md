# Relay V7.2 — Sales Command Center, Lead Intelligence & Workflow Reconstruction

Branch: `feat/relay-v72-sales-command-center`
Implementation commit: `d68eab47` (`feat(relay): V7.2 sales intelligence, sender provenance and decline handling`)
Base: `origin/main` @ `80e874a0`

This document is an honest account of what was implemented, what was verified, and
what could not be certified in this environment.

---

## 1. Root causes of the owner's actual problems

### 1.1 The declined client

The owner's example reply ("I'd say new rev; however, I'm not in the market for any
serv…") was classified by `deriveNextLeadAction` into a hard-coded branch:

```
primaryLabel: 'Client declined'
reason: 'They said "…". Relay will not follow up. Mark the lead lost, or keep it for later.'
```

That string was the whole model. It collapsed four different questions into one
binary answer:

- what the client meant (response intent),
- whether contact is allowed (communication permission),
- whether any other relationship angle exists (relevance),
- what the human should decide (disposition).

A second root cause was in the storage layer: `recordProspectReply` set the lead
status to `lost` for **every** negative reply, so a polite refusal became a closed
opportunity with no review step. Only an explicit opt-out (`DO_NOT_CONTACT`) is now
allowed to lock a record outright.

Finally, the deterministic outcome classifier (`classifyInboundReply`) did not
recognise several ordinary refusals that the conversation intent layer already knew
("not in the market", "we have our own team", "went with someone else"). A message
could therefore be stored as `positive_reply`/`replied` while the UI showed
"Client declined" — two authorities disagreeing about the same words.

### 1.2 The Daud / unverified sender thread

The database already stored provenance on outbound messages:

- `messages.sender_profile_id`
- `messages.revenue_identity_id`
- `messages.sender_attribution_status`

`mapMessage()` in `src/lib/store/supabase-store.ts` selected `*` and then **discarded
all three**. No surface could show which profile actually sent a message, who the
actor was, or whether attribution was known. Every outbound message looked identical
to an inference.

A second defect made it worse: `recordProspectReply` copied the lead's **outbound**
sending profile onto **inbound** rows and marked attribution `KNOWN`. An inbound row
is written by the client, so this attributed the client's own reply to the seller's
profile — precisely the kind of conflicting identity the owner saw.

There was also a broken deep link: the trust panel linked to `?tab=sender`, which is
not a real tab, so "Review sender" silently fell back to Overview.

---

## 2. Old versus new Sales architecture

| Concern | Before | After |
|---|---|---|
| Decline meaning | One hard-coded "Client declined" label | `assessRelationship` returns response intent, communication permission, relevance, confidence, evidence and recommended approach |
| Decline disposition | Auto status `lost` | Status stays live; negative outcome + `lost` conversation stage; owner marks declined/lost explicitly |
| Opt-out | `dead` (correct) but bypassable via "reply" | `dead`, plus an API-level gate that blocks every outbound including replies |
| Sender identity | Lead-level `senderProfileId` only; message columns dropped | Per-message provenance resolver with profile, actor, account, platform, verification, evidence |
| Timestamps | Relative only in most surfaces | Full date/time in the organisation timezone on each turn, the last-send strip and the context panel |
| Alternate opportunities | None | Evidence-gated relevance list; `technical_collaboration` only when a stored role supports it, flagged as an assumption |
| Reopen | None | `reopenLead` + `LEAD_REOPENED` audit event + Reopen control |

---

## 3. Lead classification logic

New module: `src/lib/sales/relationship-intelligence.ts`.

Four independent concepts, never collapsed:

1. **Sales opportunity state** — unchanged canonical `leads.status`
   (`new/contacted/followed_up/replied/won/lost/no/dead`). No migration to a new
   status enum was needed or attempted.
2. **Recipient response intent** — `interested`, `asking_question`, `not_now`,
   `not_interested_in_service`, `already_with_provider`, `no_contact_request`,
   `unclear`, `other`.
3. **Potential relationship relevance** — `original_service_fit`,
   `product_feedback`, `technical_collaboration`, `partnership`,
   `referral_potential`, `future_timing`, `none_supported`.
4. **Communication permission** — `permitted`, `requires_review`, `opted_out`,
   `blocked`, `unknown`.

Rules that matter:

- An explicit opt-out sets `opted_out` and offers only "Record no further contact".
- An active suppression row does the same.
- A plain decline is `requires_review`, never `permitted`-as-interest.
- A deferral keeps `future_timing` relevance and `permitted` permission.
- `technical_collaboration` is emitted only when a stored title matches a technical
  role, and it is always accompanied by an explicit "not established" assumption.
- If nothing supports an alternative angle, the answer is `none_supported` — Relay
  does not invent a reason to stay in touch.

`deriveNextLeadAction` now returns this assessment alongside `closedReason:
'client_declined'`; the "Mark the lead lost" instruction is gone.

---

## 4. Sender verification model

New module: `src/lib/sales/sender-provenance.ts`.

States:

- **VERIFIED** — inbound reply whose `thread_status` is `VERIFIED`.
- **PARTIALLY_VERIFIED** — outbound row with a resolvable sending profile and an
  authenticated local send event, no provider delivery receipt.
- **UNVERIFIED** — no profile on the row, or an inbound reply with no verified
  sender record.
- **CONFLICTING** — recorded actor does not own the sending profile, or attribution
  is `UNKNOWN`.

The system has no provider message-id column for DM sends, so **VERIFIED is never
claimed for outbound LinkedIn messages**. That is deliberate: removing the warning by
assertion would be fabrication.

Each resolved record carries: message id, direction, delivery state, verification,
explanation, evidence source, profile id/name, platform, actor id/name, account
id/label, recipient lead id, sent timestamp and conflicts.

---

## 5. Daud conversation investigation

Production data was **not available locally** (the disposable database at
`127.0.0.1:5433` contains zero rows), so the exact production message could not be
retrieved. What could be established from code and schema:

- Outbound send rows already carry `sender_profile_id`, `revenue_identity_id`,
  `sender_attribution_status`; they were persisted correctly by `markContacted`.
- The read path discarded them (`mapMessage`), so the UI could not distinguish
  assigned Rep, actor, profile and account.
- Inbound rows incorrectly inherited the lead's outbound profile and `KNOWN`
  attribution.

Fixes applied:

- `mapMessage` now maps `senderProfileId`, `revenueIdentityId`,
  `senderAttributionStatus`.
- `recordProspectReply` no longer copies the seller profile onto client replies.
- The lead header shows a prominent last-send provenance strip; every conversation
  bubble shows profile, operator, platform, verification and the exact org-timezone
  timestamp; unresolved identities state why.

If provider confirmation is genuinely absent for a given send, the UI retains
**Partially verified** and says so — it does not upgrade the label.

---

## 6. Accurate message timestamp handling

- Storage remains UTC (`timestamptz`).
- `formatFullTimestamp(iso, timezone)` in `src/lib/ui/time.ts` renders full date,
  time and IANA zone in the organisation timezone loaded from the operating policy.
- Used on conversation turns, the sender strip and the context panel's last activity.
- Drafts have no sent time and are excluded from the thread; `deliveryStateFor`
  returns `DRAFT` and the UI never shows a draft's creation time as a send time.
- Delivery states: `SENT`, `DELIVERED`, `FAILED`, `DRAFT`, `SCHEDULED`, `RECEIVED`,
  `UNKNOWN`. Only `SENT`/`RECEIVED` are produced today; `DELIVERED` requires a
  provider receipt that is not yet stored.

---

## 7. Research-backed reply system

Existing composer retained (`src/lib/conversation/composer.ts`): static system
prompt, verbatim recent window, rolling summary, claim gate, unsupported-claim
fabrication block, one corrective rewrite.

Added: **response strategies** for declined threads, exposed only when the client
has actually declined and has not opted out:

- Respectful acknowledgement
- Genuine technical connection
- Collaboration idea
- Future relationship

The strategy changes the message shape only; facts and claims remain bounded by the
existing quality gate. An opted-out contact sees a blocking notice instead of
strategy choices.

---

## 8. Lead detail redesign

- Header retains name/role/company/status and adds the **Sender identity strip**
  (profile, operator, platform, verification, exact time).
- Conversation timeline is the primary surface (default content, one tab away) and
  now carries per-message provenance.
- Context panel gained a **Relationship** section: intent, permission, possible
  angles, evidence, "not established" assumptions, and the recommended disposition
  list. Every action states whether it is permitted and why.
- `LeadTrustAndThesis` now links to the real conversation tab instead of the
  non-existent `?tab=sender`.

---

## 9. Admin all-leads visibility

- The existing dense table/pipeline remains the single operational workspace.
- New saved view **Declined** filters on the canonical client response intent
  (`NEGATIVE`), URL-persisted as `?view=declined`, with a removable filter chip.
- Pipeline stage treats a recorded lost/won conversation stage as `done`, so a
  declined-but-open opportunity does not render as "Needs reply".
- Owner/profile/platform/status/search/date filters were already present and are
  unchanged; declined filtering joins the same canonical filter contract.

---

## 10. Rep and Manager workflows

No separate rep/manager screens were duplicated. The canonical scope rules
(`resolveLeadListScope`, RLS) already give Reps their executable identities and
Managers their managed owners. Reps see assigned leads, profiles, threads, drafts,
follow-ups and exact send times through the same surfaces; Managers use the team
scope. The new provenance and decline information flows through automatically.

---

## 11. Removed/replaced navigation

Nothing was deleted. Audits found the Sales model already avoided duplicate
workspaces; the only broken navigation was the `?tab=sender` deep link, which was
pointed at the real conversation surface.

---

## 12. Screenshots

Not captured. No authenticated browser session was available against a populated
database in this environment. See §16.

---

## 13. Functional user journeys

Implemented and covered by targeted tests:

- Scenario A (declined client): classification, evidence, permission, grounded
  strategy list, decline without auto-lost, reopen.
- Scenario B (Daud outbound): provenance resolution, conflict detection, honest
  verification states, exact timestamps.
- Scenario C (admin all leads): declined filter, URL persistence.
- Scenario E (security): opt-out blocks send API; suppression blocks send API;
  cross-owner reopen denied; admin reopen allowed.

Journeys requiring a live authenticated browser session (Scenario A/B/C/D visual
flows) are **not certified** here.

---

## 14. Security results

Verified:

- Cross-org lead access: unchanged explicit org checks in `getLead` (existing).
- Explicit opt-out blocks all outbound at the conversation send boundary, including
  replies (`logSentMessage`).
- Active suppression blocks outreach and fails closed if the suppression read
  errors.
- Reopen is owner-scoped; admins may reopen for the owning rep; other reps are
  denied. `dead`/`no` cannot be reopened through the route guard.
- Inbound rows no longer borrow the seller's profile as sender.

Not re-run here: the full RLS adversarial suite (requires the staging/live harness).

---

## 15. Remaining provider limitations

- No provider delivery/message-id is stored for LinkedIn DM sends, so outbound
  verification tops out at **Partially verified**.
- No email provider receipts are wired into this provenance model.
- AI provider availability is external; the composer falls back to a plain template
  and labels it as such.

---

## 16. Verification actually executed

- `npx tsc --noEmit -p tsconfig.json` — clean.
- `npm run build` — succeeded.
- Targeted suites: 121 + 109 + 30 + 83 + 61 + 17 tests across lead lifecycle,
  conversation, outcomes, sender/profile visibility, pipeline parity — all pass.
- Broad deterministic suite: **6444 passed, 46 skipped, 5 failed**. All 5 failures
  are pre-existing environment leakage in `tests/ai-intelligence-layer.test.ts` and
  `tests/ai-routing-optimization.test.ts` (provider keys present in `.env.local`),
  unrelated to these changes.
- Migration `20261208120000_lead_reopened_event_type.sql` applied successfully to the
  disposable PostgreSQL.
- Live browser acceptance: **not run** (no populated DB/auth session). Do not treat
  any UI journey as certified.

---

## 17. Release readiness

Ready for owner review as a PR. Not merged, not deployed.

Follow-ups before production:
1. Run authenticated browser acceptance on a seeded org (Scenario A–D).
2. Decide whether to add a real `declined` lead status (requires a tenant-safe
   migration) or keep decline as outcome + conversation stage.
3. Add provider message ids / delivery receipts so outbound can reach VERIFIED.
4. Populate company/product knowledge from the live system for research grounding.
5. Decide the intended behaviour of a reopened declined lead: history (including the
   negative outcome) is deliberately preserved, so cold outreach remains blocked
   until the client writes again. Only a reply is offered. If the owner wants a
   reopened lead to be pitchable, clear the terminal outcome explicitly on reopen.
