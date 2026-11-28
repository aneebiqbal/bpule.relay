# Editorial evaluation rubric

This is the explicit, human-reviewable criteria behind the Studio editorial
suite. There are no quality percentages. Every criterion is a yes/no question
with a concrete pass and fail example, and every one maps to a deterministic
check that runs in the browser.

Run a draft through the layers in this order:

1. `critiquePost(text)` — gate + editorial critique. Returns `issues[]` and the
   exact `labels[]`.
2. `checkEvidence(text, { persona, facts })` — per-claim verdict against the
   approved persona facts. Returns `supported`, `unsupported`, `needsCitation`.
3. `detectInventedClaims(text, facts)` — firsthand stories, achievements, client
   stories and numbers that the approved facts do not contain.
4. `checkPersonaAlignment(text, profile)` — does the draft read like this persona
   writing to this audience?
5. `checkVisualPrompt(prompt)` — is the image prompt usable?

A draft is **clean** only when all five layers return nothing. The nine clean
scenarios in `tests/fixtures/editorial-scenarios.ts` must stay clean; they are
the regression floor.

---

## 1. Unsupported metric — `UNSUPPORTED_METRIC`

**Pass:** every outcome number (percent, multiple, dollars, points, or a number
next to an outcome verb such as *dropped, grew, lifted, cut*) sits in a sentence
that names its source: first person (`We measured…`, `We cut…`, `I grew…`) or a
citation (`according to…`, `data from…`, `in production`).

**Fail:** the number appears with no anchor, or with an anchor verb that is not
in the approved list.

**Why:** an outcome number without a source is the easiest thing for a reader to
dispute and the easiest for a model to invent. The gate already enforces this
for `%` and `x` metrics; `findUnsupportedMetrics` extends it to dollars and
outcome verbs.

**Scenario:** `swe-invented-metric` — “Deploy time dropped 47% after the
change.” fails. `swe-clean-pipeline` — “We measured the new path at 6 minutes per
deploy…” passes.

## 2. Invented claim — `detectInventedClaims`

Kinds: `achievement`, `firsthand_story`, `client_story`, `metric`.

**Pass:** the sentence either matches an approved fact, or every number in it
appears in the approved facts.

**Fail:** a firsthand project, achievement or client story that is absent from
the approved facts; or a number that is absent from the approved facts. A
topic-level fact match does **not** excuse a number the facts do not contain.

**Why:** the approved facts are the boundary of what this persona may claim.
The check never says a claim is false; it says “confirm before publishing”.

**Scenarios:** `founder-invented-achievement` (two achievements),
`hr-invented-client-story` (client story + number + firsthand story),
`writer-invented-achievement`, `recruiting-unsupported-metric`.

## 3. Dropped word / incomplete sentence — `INCOMPLETE_SENTENCE`

**Pass:** every sentence has a finite verb and no stranded determiner or
preposition (`an of`, `that to`, `the,`), and the text does not stop mid-thought.

**Fail:** a sentence with a dropped word or a fragment. The gate maps
`MALFORMED_SENTENCE` to this label and `findMalformedSentences` supplies the
excerpt; `findIncompleteSentences` catches line-level truncation.

**Why:** dropped words are the signature of a template that was filled by a
model and never read by a human.

**Scenarios:** `swe-dropped-word` (“a migration that to backfill…”),
`marketing-dropped-word` (“built an of one audience segment”),
`writer-dropped-word` (“written an of two words”).

## 4. Malformed statistic — `MALFORMED_NUMBER`

**Pass:** digits and units are separated (`30 percent`, `30%`) or use a known
unit (`30minutes`).

**Fail:** `30percent`, `under10`, `34percent`, `48percent`. `findMalformedNumbers`
returns the exact token; the gate adds `BAD_SPACING`.

**Why:** fused digits are a formatting bug that survives publish and looks
automated.

**Scenarios:** `recruiting-malformed-stat`, `product-malformed-number`,
`writer-malformed-stat`.

## 5. Repetitive generic hook — `GENERIC_HOOK`, `REPETITION`, `BANNED_HOOK`

**Pass:** the first line could only have been written by this person (a
specific number, project or observation), and no sentence is a near-duplicate of
another.

**Fail:** openers such as “Today I want to talk about…”, “Most people don’t…”,
“Here’s what…”, or a sentence repeated verbatim. `BANNED_HOOK` is the gate’s
hard ban; `GENERIC_HOOK` is the softer editorial signal; `REPETITION` is the
near-duplicate check.

**Why:** a generic opener is interchangeable with every other post on the feed.

**Scenarios:** `recruiting-repetitive-hook` (generic opener repeated verbatim),
`founder-generic-hook`, `product-generic-hook` (banned opener).

## 6. Weak conclusion — `WEAK_CONCLUSION`

**Pass:** the final sentence is a specific takeaway or a real question about the
reader’s situation.

**Fail:** a generic sign-off — “What do you think?”, “Feel free to share your
thoughts.”, “Thanks for reading.”, “Hope this helps.”, “In conclusion…”.

**Why:** the last line is the only one every reader sees; a sign-off wastes it.

**Scenarios:** `founder-weak-conclusion`, `marketing-weak-conclusion`,
`design-weak-conclusion`.

## 7. Visual prompt — `checkVisualPrompt`

**Pass:** non-empty, at least 30 characters, names a concrete subject, contains
no placeholder, does not stop mid-thought, and has balanced quotes/parentheses.

**Fail labels:** `EMPTY_VISUAL_PROMPT`, `VISUAL_PROMPT_TOO_SHORT`,
`VISUAL_PROMPT_TOO_GENERIC` (names a medium but no subject), 
`VISUAL_PROMPT_TEMPLATE` (`[insert concept here]`), `VISUAL_PROMPT_TRUNCATED`,
`VISUAL_PROMPT_UNBALANCED`.

**Why:** a broken prompt silently produces a bad image next to an otherwise
clean post.

**Scenarios:** `hr-empty-visual` (empty prompt, text is clean),
`design-broken-visual` (placeholder prompt, text is clean).

## 8. Persona / audience alignment — `checkPersonaAlignment`

**Pass:** the draft carries at least one of the persona’s own subject-matter
terms, does not carry more of another profession’s terms than its own, and does
not mention a topic the persona avoids.

**Fail reasons:** “No subject-matter signal for a `<role>`”, “Reads more like
`<other profession>` than `<profession>`”, or “Mentions a topic this persona
avoids: `<topic>`”.

**Why:** a draft that is grammatically fine but written for a different reader
still fails the persona. This is a deterministic, reviewable call, not a score.

**Scenarios:** `hr-persona-mismatch` (HR persona posting Kubernetes),
`design-persona-mismatch` (design persona posting recruiting).

## 9. Revision guarantees — `revisePost`

**Pass:**
- A manual edit outside the selected range is byte-identical afterwards
  (`unchangedOutsideSelection`).
- `honest` removes unsupported claims and numbers without inventing support and
  without introducing new numbers.
- `different angle` changes the opening line and preserves every sentence.

**Fail:** the selection boundary leaks, the revision fabricates a number, or the
regenerated angle is byte-identical to the input.

**Why:** the editor is a human tool; a revision must never destroy adjacent work
or launder an invented claim.

---

## Editor UI surfaces

Surface these exports from `src/lib/content/editorial`:

| Surface | Export |
| --- | --- |
| Caption critique | `critiquePost`, `CritiqueIssue`, `PostCritique`, `CritiqueLabel` |
| Evidence panel | `checkEvidence`, `EvidenceReport`, `ClaimCheck`, `ClaimVerdict` |
| Invention panel | `detectInventedClaims`, `InventedClaim`, `InventedClaimKind` |
| Persona fit | `checkPersonaAlignment`, `PersonaAlignment`, `PersonaProfile`, `PROFESSION_KEYS` |
| Visual prompt | `checkVisualPrompt`, `isVisualPromptUsable`, `VisualPromptIssue`, `VisualPromptLabel` |
| Revision | `revisePost`, `ReviseOptions`, `ReviseResult`, `ReviseSelection`, `ReviseTone` |
| Metric helper | `normalizeMetricValue` |

`ApprovedFacts` is `readonly (ApprovedFact | string)[]`; `ApprovedFact` carries
`text`, optional `source` and `provenance`
(`self_reported | measured | cited | unknown`).

## Gaps found and fixed while building the suite

These were real defects in the shared checks, fixed additively:

1. **Decimal splitting.** `splitSentences` treated the period in `2.1%` as a
   sentence boundary, which manufactured incomplete sentences and unsupported
   metrics. Periods between digits are now decimals.
2. **Fragment false positives.** `isSentenceFragment` flagged ordinary sentences
   whose verb was missing from a fixed list (“Product-market fit arrived…”,
   “The exit interviews pointed…”). Regular past-tense and third-person forms
   are now finite; `-ing` participles remain fragments.
3. **Range false positives.** The dropped-number pattern flagged every
   “from 500 to 2,000” as a dropped word. It now requires the stranded
   preposition to be followed by punctuation.
4. **Anchor coverage.** Self-reported outcome verbs (`grew`, `lifted`,
   `negotiated`, `redesigned`, …) are now metric anchors; without them a
   first-person result was flagged as unsupported even though the persona is
   the source.
5. **Fact-match excuse.** A topic-level fact match no longer excuses a number
   the approved facts do not contain; otherwise “50,000 subscribers” was
   excused by a fact about “5,000 subscribers”.
6. **First-person verb coverage.** `closed`, `wrote`, `filled`, `published`,
   `negotiated`, `replaced`, `kept`, `sourced`, `lifted`, `dropped`, `held` and
   others are now recognised as firsthand claims.
7. **Client stories.** `detectInventedClaims` / `checkEvidence` now review
   client/customer stories even when they contain no number.
8. **Angle regeneration.** `revisePost` understands “different angle” and
   guarantees a different opening with every sentence preserved.
