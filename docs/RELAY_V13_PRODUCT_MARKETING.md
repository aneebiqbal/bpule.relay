# Relay V13 — Product Marketing Effectiveness

Agent A5. Baseline `27d5ab3a` (V12.3). Branch `v13-a5`.

Scope: the product marketing path only — admin product lifecycle, Marketing-mode
selection, product relevance gating, claim support, and decline/opt-out
protection. No bulk campaigns, no automated messaging, no new marketing
dashboard.

---

## 1. Current state (verified, with file:line)

Products are **not** a parallel table. V12.2 put a structured `product` JSONB on
the canonical versioned knowledge base, so a product inherits the existing
draft → published → archived lifecycle, approval metadata, `supersedes_id` chain
and org RLS.

- Migration `supabase/migrations/20261214000000_v122_company_products.sql:15`
  adds `company_knowledge_entries.product` and
  `company_knowledge_revisions.product` (additive, no policy change).
- `src/lib/knowledge/service.ts`
  - `normalizeProductProfile` `:184` — coerces untrusted payload; name/description required.
  - `registerProduct` `:544` / `editProduct` `:574` — draft v1 / new draft version.
  - `publishEntry` `:428` — sets `status='published'`, `approved_by`, `approved_at`.
  - `archiveEntry` `:514` — sets `status='archived'`.
  - `projectPublishedProducts` `:695` — published, unexpired, latest version per key.
  - `listPublishedProducts` `:735` — org-scoped read for the rep catalog.
- API
  - `src/app/api/products/route.ts:16` — any signed-in org member; published only.
  - `src/app/api/admin/products/route.ts:37` — admin list/register.
  - `src/app/api/admin/products/[id]/route.ts:40` — admin update (new draft) / publish / archive.
- Brief / generation
  - `src/lib/ai/draft.ts:150` — `DraftInput.selectedProduct`.
  - `src/app/api/leads/[id]/draft/route.ts:128` — resolves `productId` against the
    published catalog; unknown/unpublished → no product (`:146` swallows catalog
    failure so drafting is never blocked).
  - `src/lib/ai/brief.ts:352` — product named only when mode is commercial, the
    objective is commercial, and a message is warranted; prohibited claims join
    `neverClaim` (`:370`).
  - `src/components/lead-workspace-simple.tsx:157` — product picker fetch; `:1154`
    — Marketing-mode `<select>`; `:349` — sends `productId`.

### What worked before this change

- Versioned products with approval metadata and a revision ledger.
- Rep catalog exposes published, unexpired, latest-version products only.
- Marketing mode + commercial objective + warranted message gates the product.
- Personal mode, silent objectives, declines, opt-outs and closures omit it.
- Prohibited claims are surfaced in `neverClaim`.

### Real gaps found

1. **Archived products could be re-promoted.** `publishEntry` set
   `status='published'` on any entry, including an archived one. The product
   route's `publish` action would undo an archive.
2. **Product-level `retired` was ignored.** `projectPublishedProducts` filtered
   on the knowledge entry status only; a product whose profile `status` was
   `retired` stayed in the marketing catalog.
3. **Admin-approved product claims were not supported by the gate.** The gate's
   `approvedClaims` came from sender proof/profile only
   (`src/lib/ai/draft-stream.ts:153`), so a legitimate line such as “Our platform
   automates outbound sequencing.” was flagged `grounding` and withheld.
4. **No revision stamp on the selection.** The brief carried name/description/
   claims but no revision identity, so a cached prompt/keyed draft had no
   explicit revision to invalidate against.
5. **Decline/opt-out protection was untested** in the product path.

---

## 2. Gaps closed (this change)

### 2.1 Revision invalidates stale cached claims/drafts

New `src/lib/relay/product-marketing.ts`:

- `productRevisionKey({ id, key?, version? })` — the selection's revision stamp.
  A revision is a new knowledge entry row, so `id` changes; `key@version` is the
  human-readable equivalent when known.
- `isMarketableProduct` — the product-level marketability guard the catalog uses.

`src/lib/ai/brief.ts`:

- `CommunicationBrief.product` now carries `revision`
  (`src/lib/ai/brief.ts:85`) and `buildCommunicationBrief` renders
  `· revision <stamp>` (`:436`). The brief is injected into the writer prompt, so
  the AI runtime cache key (`cacheKey` over system+user) changes on revision and
  a cached draft/claim set from the prior revision cannot be reused. Note the
  streaming draft path currently passes `skipCache: true`
  (`src/lib/ai/draft-stream.ts:187`), so this stamp is a correctness/audit guard
  for the cached legacy path and any future cache use, not a live cache purge.

### 2.2 Archived products cannot be promoted or selected

- `publishEntry` (`src/lib/knowledge/service.ts:428`) now throws
  `KnowledgeEntryArchived` when the entry is already archived. Archive is
  terminal; reviving a product means a new draft version, not re-publishing the
  archived row.
- `src/app/api/admin/products/[id]/route.ts:82` and
  `src/app/api/knowledge/[entryId]/route.ts:92` map that error to **409**.
- `projectPublishedProducts` (`src/lib/knowledge/service.ts:695`) now also skips
  products whose profile `status === 'retired'`. Entry-level archived was already
  excluded; this closes the product-level archive hole.
- Existing references degrade safely: an unknown/archived/retired id is absent
  from `projectPublishedProducts`, and the draft route re-resolves the id against
  that catalog on every request.

### 2.3 Relevance: irrelevant omitted, relevant claims supported

- The existing brief gate (mode + commercial objective + warranted message) is
  unchanged and now pinned by tests.
- `src/lib/ai/draft-stream.ts:154` appends `input.selectedProduct.approvedClaims`
  to the gate's `approvedClaims`, so an admin-approved product claim is supported
  while an unsupported one is still withheld.

### 2.4 Decline / opt-out protection

Behaviour verified (decline → `requires_review`; explicit opt-out → `opted_out`;
`dead`/`no` → `blocked`; closed → silent objective) and pinned by tests. No code
change was needed.

---

## 3. Evidence

New test: `tests/v13-product-marketing.test.ts` (14 tests).

```
npx vitest run tests/v13-product-marketing.test.ts \
  tests/v122-product-marketing.test.ts tests/v122-company-products.test.ts \
  tests/v9-company-knowledge.test.ts
→ 31 passed
```

Regression checks around the touched code:

```
npx vitest run tests/communication-brief.test.ts tests/communication-brief-contract.test.ts \
  tests/qa-relay-message-quality-eval.test.ts tests/qa-relay-message-quality-invariants.test.ts \
  tests/v123-claim-grounding.test.ts tests/email-claim-safety.test.ts
→ 69 passed

npx vitest run tests/v122-ablation.test.ts tests/qa-rqa-session2.test.ts \
  tests/hardening-regression-daria.test.ts tests/bug-report-nov27.test.ts
→ 70 passed, 1 skipped
```

`npx tsc --noEmit` clean; `eslint` 0 errors on the changed files (only
pre-existing `draft-stream.ts` unused-symbol warnings).

Test families: revision stamp changes/stability; archived re-publish refused;
retired/archived omitted; stale selection degrades to no pitch; commercial-only
relevance; silent objective omitted; prohibited claims surfaced but never
expertise; gate supports an approved product claim and withholds an unsupported
one; decline/opt-out/dead/closed never pitch.

---

## 4. What still needs browser E2E (integrator)

- **No admin product UI exists.** `/api/admin/products` (list/register) and
  `/api/admin/products/[id]` (update/publish/archive) are wired, but no page
  calls them; the knowledge workspace does not manage the structured product
  payload. Browser acceptance needs either an admin product screen or an
  API-driven fixture.
- **Composer product list is fetched once on mount**
  (`lead-workspace-simple.tsx:157`). A revision made while the composer is open
  leaves the dropdown stale until reload; the server still degrades safely
  (stale id → no product), but the rep may not see the new version until refresh.
- **Prohibited claims are prompt-level, not gate-enforced.** `neverClaim` tells
  the writer what not to say; the gate does not yet reject a prohibited claim
  verbatim. Accepted for V13; a future guard would add a `neverClaim` input to
  `evaluateCommunication`.
- **`internal` product status is still marketable.** Only `retired` is excluded.
- No browser run was performed by this agent (per task: browser verification is
  owned by the integrator).

---

## 5. Files changed

- `src/lib/relay/product-marketing.ts` (new)
- `src/lib/knowledge/service.ts` (archived guard, retired filter, new error class)
- `src/lib/ai/brief.ts` (product revision stamp)
- `src/lib/ai/draft-stream.ts` (product approved claims reach the gate)
- `src/app/api/admin/products/[id]/route.ts` (409 mapping)
- `src/app/api/knowledge/[entryId]/route.ts` (409 mapping)
- `tests/v13-product-marketing.test.ts` (new)
- `docs/RELAY_V13_PRODUCT_MARKETING.md` (new)

`src/lib/knowledge/service.ts` and `src/app/api/knowledge/[entryId]/route.ts`
are outside the nominal A5 glob but are the shared product-versioning authority;
the changes are two guards and an error mapping, nothing restructured.
