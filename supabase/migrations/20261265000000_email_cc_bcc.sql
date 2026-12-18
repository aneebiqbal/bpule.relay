-- 20261265000000: Cc/Bcc on prepared email drafts and sent messages.
--
-- Additive and idempotent. A draft or message with no extra recipients keeps
-- an empty array, so historical rows are unchanged. Addresses are normalized
-- lowercase by the service before they reach these columns; the database only
-- stores what was actually prepared or sent.

begin;

alter table public.prepared_email_drafts
  add column if not exists cc text[] not null default '{}',
  add column if not exists bcc text[] not null default '{}';

alter table public.email_messages
  add column if not exists cc text[] not null default '{}',
  add column if not exists bcc text[] not null default '{}';

commit;
