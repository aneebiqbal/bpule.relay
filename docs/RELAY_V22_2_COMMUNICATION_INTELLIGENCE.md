# RELAY V22.2 — Communication & Commercial Intelligence

**Status:** in progress. Two batches are implemented, tested and committed on
`main`. Production deploy remains owner-gated (pushing auto-deploys).

- Batch 1: `d695242c` — canonical professional suitability + requirement extraction
- Batch 2: `a002da58` — guarded research fetch + Upwork conversation memory + email voice

## 1. Baseline (verified)

`main` at `2adffc70`, V22.1 committed locally (`f27557a7`, not pushed). Four live
profile↔opportunity formulas were found, each on different surfaces:

| Surface | Authority | Number shown |
|---|---|---|
| Job capture, opportunities, Today, Proposal Studio | `upwork-os/matching.ts` | `suitability` |
| Job detail, apply, prepare | `relay/sender-routing-engine.ts` | `matchScore` + `suitability` |
| Proposal generate, referral picker | `profile-match.ts` | `matchScore` |
| Shadow/compare only | `scoring-v4/sender-ranker.ts` | unwired |

Requirement extraction used four independent vocabularies and treated product
categories as capabilities.

## 2. Lawwha diagnostic (reproduced deterministically)

Synthetic growth-marketing post ("SaaS Growth Marketing Manager", requirements
text mentioning SaaS / AI / Git), a digital-growth profile and a DevOps profile,
run through the pre-change code:

| Observation | Before |
|---|---|
| Extracted required skills | `ai, saas, seo` |
| Org matcher | Madiha 49 `weak`; Hassan 30 `no_match` |
| Job-detail matcher | Madiha 30 rel / 53 abs; Hassan 0 / 0 |
| Generic profile match | Madiha 47; Hassan 0 |

Root causes confirmed:

1. **No marketing/growth specialization** in the role taxonomy — a growth
   marketer resolved to `other` (Individual contributor) and was scored as a
   weak engineer.
2. **Product categories treated as capabilities** — `saas` became a mandatory
   skill and also an industry, producing "No saas domain evidence".
3. **Generic terms** (`ai`, `git`) admitted without role/context qualification.
4. **Equivalent skills not deduplicated** and four skill lists disagreed.
5. **Four suitability formulas** with three different eligibility caps
   (15 / 20 / 30), so the same person and job produced different numbers per screen.

## 3. Canonical architecture

New authority: `src/lib/professional-suitability/`

- `roles.ts` — one specialization taxonomy (engineering, product, design,
  growth/marketing, SEO, content, social, email, brand, product marketing,
  data/marketing analyst, business development).
- `vocabulary.ts` — classifies every term as `capability`, `product_category`,
  `generic_tool`, `ambiguous` or `noise`, using role + posting context.
- `requirements.ts` — `buildRequirement` / `buildRequirementFromCapabilities`
  produce the classified requirement (mandatory/preferred capabilities, client
  domains, objectives, commercial constraints, exclusions, unknowns).
- `suitability.ts` — `evaluateProfessionalSuitability`, the single scoring
  authority (`professional_suitability_v1`). Mandatory-eligibility failure caps
  suitability at 20 everywhere.

Wired consumers:

- `upwork-os/matching.ts` (Upwork capture / opportunities / Today / Proposal Studio)
- `relay/sender-routing-engine.ts` (job detail, apply, prepare, LinkedIn,
  lead analysis) — comparative ranking keeps only small tie-breakers; the
  displayed number is canonical suitability
- `profile-match.ts` (proposal generate, referral picker)
- `upwork/score.ts matchProfilesToJob` passes role/source text so ambiguous
  terms resolve identically on both paths

Capture now stores classified capabilities, so `SaaS`, `AI` and `Git` no longer
enter `required_skills` unless the role and context qualify them.

## 4. After (same synthetic scenario)

| Observation | After |
|---|---|
| Classified required capabilities | `SEO` (saas → product category, ai → ambiguous, git → generic tool) |
| Specialization | `growth_marketer` |
| Org matcher | Madiha 77 `consider`; Hassan 20 `no_match`, ineligible |
| Job-detail suitability | Madiha 77; Hassan 20 — identical to org matcher |
| Pair with a second marketer | `bestProfileId = madiha` (comparison ready) |

A single knowledgeable candidate is still capped and held for human review
(never auto-applied), preserving the existing honesty rule.

## 5. Communication engine work (batch 2)

- **Upwork conversation memory is now read.** Approved relationship state,
  agreed requirements, unresolved questions and promises are injected into
  proposal and reply generation, so the writer cannot repeat an answered
  question or contradict a commitment. Previously `upwork_os_conversations`
  existed but the writers never read it.
- **Email drafting honours the approved voice card** via the canonical
  `injectStyleCard`; previously email had no voice at all.
- **Guarded public fetch** (`src/lib/research/safe-fetch.ts`): scheme allowlist,
  private/loopback/link-local rejection (literal + DNS), re-validated redirects,
  robots.txt for `User-agent: *`, bounded size/timeouts. Both live fetch paths
  (`growth/research.ts`, `job-discovery/verify.ts`) now use it.

Known limit: DNS is resolved before the request but the connection uses the
hostname, so DNS rebinding is not fully excluded (documented in the module).

## 6. Tests and gates

- `tests/professional-suitability.test.ts` — 8 checks: vocabulary
  classification, dedupe, role detection, Lawwha recommendation, org/routing
  suitability identity, weak-fit vs missing-evidence separation.
- `tests/research-safe-fetch.test.ts` — 4 checks: private/loopback rejection,
  redirect revalidation, robots enforcement, success path.
- Targeted suites green: sender routing, V20.5 matching regression, Upwork job
  match, Upwork revenue OS, job-match recommendation, sender comparison
  readiness, email prepare/send integration.
- Full unit suite (post-guard): **8,371 passed / 1 failed / 89 skipped**. The single
  failure is `tests/hardening-regression-daria.test.ts`, a live-provider draft
  test that passes in isolation (4/4, ~40 s) and fails only under full-suite
  parallel load when the provider call aborts. It exercises `streamDraft`,
  which this workstream did not modify; the earlier email-store guard failure
  is fixed and its integration file passes (20/20).
- `tsc --noEmit` clean; ESLint 0 errors on changed files (pre-existing warnings
  untouched); production build clean (`next build`).

## 7. Honest remaining gaps (not implemented)

These parts of the V22.2 brief are real and not done yet. They are listed so
they are not mistaken for delivered:

1. Per-channel voice profiles (voice table has rep/profile, no channel).
2. Client-research dossier built from client-supplied URLs with provenance,
   page discovery and product-review research.
3. Proposal alternatives that vary strategy (today: one approach string).
4. Paragraph-level rewrite control surface.
5. Historical communication-quality audit and the 100-point rubric harness.
6. Transferred-lead priority surfacing in Today beyond the existing Upwork
   referral queue.
7. Upwork decision UI redesign to the exact field set in the brief.
8. LinkedIn/email/direct-apply intent and next-action wiring described in the
   brief.

No external message, application or marketplace data was used. No production
deploy was performed.
