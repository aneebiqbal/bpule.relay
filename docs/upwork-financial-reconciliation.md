# Upwork revenue ↔ canonical contract reconciliation

Status: **investigated; idempotent workflow implemented; production apply is
owner-gated.** No production financial row was created or changed by this work.

## 1. Authorities

| Authority | Table | Role |
|---|---|---|
| Financial | `client_contracts` | Canonical company revenue: agreed (`budget_earned`), invoiced (`invoiced_amount`), collected (`collected_amount`), status. |
| Upwork evidence | `upwork_os_outcomes` | Source truth for an Upwork deal: `stage` (`offer`/`negotiation`/`won`/`lost`), `agreed_rate`, `revenue_agreed`, `revenue_invoiced`, `revenue_collected`, `confirmed_at`. |
| Upwork attribution | `upwork_os_submission_profiles` | Profile and preparer behind a submission; joins revenue to a profile/rep. |

`reports/revenue` and `business-performance` read `client_contracts` through
`revenueSummary`. Upwork outcomes were **not** connected to that authority: they
were invisible to company revenue. That is a contribution gap, not double
counting. Double counting becomes possible only if a person also keys the same
deal into `client_contracts` manually; there was no key to prevent it.

## 2. Findings

1. `client_contracts` is lead-keyed (`lead_id`) and `revenueSummary` skipped every
   lead-less row. Upwork deals have no lead, so even an attributed contract would
   have been excluded.
2. `upwork_os_outcomes` has no unique key on `job_id`; `recordOutcome` inserts a
   new row on every call. Re-recording an outcome creates duplicates, and the
   Upwork insight sum (`agreed: outcomes.reduce(...)`) would double count.
3. Offers and negotiations already carry `revenue_*` fields but are not contracts;
   without a stage rule they could be mistaken for agreed revenue.
4. Invoiced and collected amounts existed on the Upwork outcome but no path
   connected them to the canonical `invoiced_amount` / `collected_amount`.

## 3. Canonical workflow (implemented)

- Migration `20261234000000_client_contracts_upwork_attribution.sql` adds
  `upwork_job_id` / `upwork_outcome_id` and a **unique partial index** on
  `(organization_id, upwork_job_id) where upwork_job_id is not null`. One
  confirmed Upwork job → at most one canonical contract, so re-runs cannot
  duplicate.
- `src/lib/revenue/upwork-attribution.ts`:
  - `planUpworkContractReconciliation` — pure plan over fetched rows; writes
    nothing. Emits before-images, after-images, confidence and reasons.
  - `buildUpworkContractRow` — maps a `won` outcome to the canonical row. Agreed
    value is written to `budget_earned`; invoiced/collected are copied only when
    present and only ever **raised**.
  - Offers, negotiations and losses create nothing; a lost outcome never
    overwrites an agreed contract.
  - `applyUpworkContractProposals` — org-scoped upsert through
    `client_contracts` (admin policy).
- `revenueSummary` now counts a lead-less row only when it carries
  `upwork_job_id`; all other lead-less rows stay excluded. Attributed contracts
  therefore contribute to company revenue with `acquisition_source = 'upwork'`
  and remain filterable through `sourceBucket: 'upwork'`.
- `scripts/upwork-reconcile-contracts.mjs` — tenant-scoped. Default is a dry
  run writing a JSON report. `--apply` requires the explicit
  `--approve "I APPROVE RECONCILE"` string; it still never deletes and never
  lowers money.

## 4. Stage discipline

| Upwork stage | Canonical effect |
|---|---|
| `offer` | none — an offer is not revenue |
| `negotiation` | none — terms aren't agreed yet |
| `won` | one attributable contract at `revenue_agreed`; invoiced/collected copied only when explicitly recorded |
| `lost` | none — never creates or erases an agreed contract |

Agreed, invoiced and collected remain separate columns end to end. No agreed
value is ever summed as collected.

## 5. Dry-run evidence

`artifacts/upwork-revenue-os/financial-reconciliation.json` was produced from an
isolated local fixture (`relay_local_mac`, organization
`11111111-…-1111`): one won Upwork outcome, agreed 5000 USD, invoiced 2000 USD,
no collected amount.

- Plan: 1 insert, 0 updates, 0 skipped; agreed total 5000, invoiced total 2000,
  collected total 0.
- Applied once locally, then replanned: 0 inserts, 0 updates, **1 unchanged** —
  the workflow is idempotent.
- Before-image: none. After-image: `upwork_job_id`, `upwork_outcome_id`,
  `acquisition_source=upwork`, `budget_earned=5000`, `invoiced_amount=2000`,
  `collected_amount=null`, confidence `medium` (no submission profile in the
  fixture).

## 6. Production procedure (owner-gated)

1. Apply migration `20261234000000` through the authorized deployment workflow.
2. Run the read-only report with a service-role connection:
   `DATABASE_URL=… node scripts/upwork-reconcile-contracts.mjs --organization <uuid>`.
3. Review the proposed rows and before-images.
4. Only the owner may apply:
   `… --apply --approve "I APPROVE RECONCILE"`.
5. Re-run the dry run; expect `unchanged` for every attributed job.

Historical production data was **not** read or changed: no production database
credential is available in this session. The local run above is the isolation
evidence.

## 7. Residual risk

`upwork_os_outcomes` should gain a uniqueness rule on `job_id` (or the writer
should upsert) so the evidence ledger itself cannot accumulate duplicates. That
change touches live Upwork behaviour and is deferred under the feature freeze;
the attribution planner already collapses duplicate proposals onto the single
canonical key.
