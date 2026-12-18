-- Screening questions are either known absent, known present or unknown.
-- An empty array alone cannot tell "the client asked nothing" from "the source
-- never showed the questions", and treating both as absent made Proposal Studio
-- silently drop answers the client actually required.
alter table upwork_jobs add column if not exists screening_questions_state text not null default 'unknown';

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_name = 'upwork_jobs' and column_name = 'screening_questions' and data_type = 'jsonb'
  ) then
    update upwork_jobs
       set screening_questions_state = 'known_present'
     where jsonb_array_length(screening_questions) > 0;
  elsif exists (
    select 1 from information_schema.columns
    where table_name = 'upwork_jobs' and column_name = 'screening_questions' and data_type = 'ARRAY'
  ) then
    update upwork_jobs
       set screening_questions_state = 'known_present'
     where array_length(screening_questions, 1) > 0;
  end if;
end $$;
