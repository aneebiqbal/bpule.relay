-- RELAY V20 — one active channel identity per person + CANONICAL channel.
--
-- The original constraint keyed on the legacy `revenue_identities.channel`
-- enum. Every custom channel collapses to 'other', so two configured channels
-- on the same person (for example Fiverr and Contra, both legacy 'other')
-- violated the unique index and could not coexist. The canonical channel
-- reference (`channel_id`) is what actually distinguishes them; when it is
-- absent we fall back to the legacy enum, preserving the old behaviour for
-- historical rows.
--
-- Safe to apply: the old index forbade exactly the rows the new key admits, so
-- no existing active row can conflict.

drop index if exists public.ri_one_active_person_channel_idx;

create unique index if not exists ri_one_active_person_channel_idx
  on public.revenue_identities (person_key, coalesce(channel_id::text, channel))
  where status = 'active';
