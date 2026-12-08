-- 20261212040000: V10.1 index — per-org knowledge revision history.
--
-- listRevisions() filters company_knowledge_revisions by organization_id and
-- orders by created_at desc, and the RLS select policy applies the same
-- organization predicate. Without an index every org's history view seq-scanned
-- the whole table and sorted it. Additive and idempotent.
create index if not exists company_knowledge_revisions_org_created_idx
  on public.company_knowledge_revisions (organization_id, created_at desc);
