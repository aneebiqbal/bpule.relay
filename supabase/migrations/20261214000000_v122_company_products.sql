-- ============================================================================
-- V122: Structured company products.
--
-- Extends the canonical versioned knowledge base instead of adding a parallel
-- product table. A nullable JSONB payload rides on product-category entries
-- (and on each revision snapshot) so an approved product keeps the same
-- draft -> published -> archived lifecycle, approval metadata, supersedes_id
-- chain and org RLS as every other knowledge entry.
--
-- Additive only. No new table, no policy change, no seed: the existing v9
-- product:relay / product:clipdesk text entries are preserved untouched and
-- structured fields are filled by an admin through the product API.
-- ============================================================================

alter table company_knowledge_entries
  add column if not exists product jsonb;

alter table company_knowledge_revisions
  add column if not exists product jsonb;

comment on column company_knowledge_entries.product is
  'Structured product profile for category=''product'' entries: name, description, website, status, target_customer_profiles[], problems_solved[], verified_capabilities[], use_cases[], pricing, supporting_evidence[], approved_claims[], prohibited_claims[], industries[], commercial_objectives[]. Null for non-product entries.';
comment on column company_knowledge_revisions.product is
  'Exact product payload approved in that version; append-only snapshot for audit.';
