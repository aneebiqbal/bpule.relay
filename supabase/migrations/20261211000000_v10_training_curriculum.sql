-- ============================================================================
-- V10: Editable, versioned BD onboarding curriculum.
--
-- The eight-day program becomes per-tenant content (the same shape as company
-- knowledge): a curriculum version owns ordered days, days own exercises with
-- STABLE text ids (`d1-e1`). Because progress rows reference that stable id,
-- editing prompts/rubrics or publishing a new version never orphans a trainee's
-- work — a row keeps counting while its exercise id still exists in the
-- published curriculum.
--
-- Additive only. Every read/write is scoped by organization_id; days and
-- exercises reach their tenant through the parent curriculum.
-- ============================================================================

create table if not exists training_curricula (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  key text not null,
  version integer not null,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  title text,
  summary text,
  published_at timestamptz,
  published_by uuid references reps(id),
  created_by uuid references reps(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, key, version)
);

create index if not exists training_curricula_org_key_idx
  on training_curricula (organization_id, key);
create index if not exists training_curricula_org_status_idx
  on training_curricula (organization_id, status);

create table if not exists training_curriculum_days (
  id uuid primary key default gen_random_uuid(),
  curriculum_id uuid not null references training_curricula(id) on delete cascade,
  day int not null,
  title text,
  summary text,
  skills jsonb not null default '[]'::jsonb,
  duration_minutes int,
  position int not null default 0,
  unique (curriculum_id, day)
);

create index if not exists training_curriculum_days_curriculum_idx
  on training_curriculum_days (curriculum_id, position);

create table if not exists training_curriculum_exercises (
  id text not null,
  curriculum_id uuid not null references training_curricula(id) on delete cascade,
  day_id uuid not null references training_curriculum_days(id) on delete cascade,
  kind text not null check (kind in ('reading', 'practice', 'scenario', 'quiz', 'assessment')),
  prompt text not null,
  expected_points jsonb not null default '[]'::jsonb,
  rubric jsonb not null default '[]'::jsonb,
  position int not null default 0,
  status text not null default 'published' check (status in ('draft', 'published')),
  -- Composite key: a stable id (`d1-e1`) is unique within one curriculum version
  -- and may recur across versions, which is what lets a draft copy keep every
  -- trainee's progress attached to the same exercise.
  primary key (curriculum_id, id)
);

create index if not exists training_curriculum_exercises_curriculum_idx
  on training_curriculum_exercises (curriculum_id, position);
create index if not exists training_curriculum_exercises_day_idx
  on training_curriculum_exercises (day_id);

-- ============================================================================
-- Progress versioning.
--
-- `curriculum_version` is an audit stamp; `curriculum_exercise_id` mirrors the
-- stable exercise id so a row remains attributable even if the live curriculum
-- later renumbers content. Existing rows are attributed to the static version
-- they were written against.
-- ============================================================================

alter table training_progress add column if not exists curriculum_version text;
alter table training_progress add column if not exists curriculum_exercise_id text;

update training_progress
set curriculum_version = 'bd-onboarding-v1-2026-12-09'
where curriculum_version is null;

update training_progress
set curriculum_exercise_id = exercise_id
where curriculum_exercise_id is null;

create index if not exists training_progress_org_rep_version_idx
  on training_progress (organization_id, rep_id, curriculum_version);

-- ============================================================================
-- RLS — org members read the curriculum; writes are limited to the org's
-- owner/admin/manager (the API gate admits the same roles). Days and exercises
-- inherit tenancy from their parent curriculum.
-- ============================================================================

alter table training_curricula enable row level security;
alter table training_curriculum_days enable row level security;
alter table training_curriculum_exercises enable row level security;

drop policy if exists training_curricula_select on training_curricula;
create policy training_curricula_select on training_curricula
  for select to authenticated
  using (organization_id = current_org_id());

drop policy if exists training_curricula_insert on training_curricula;
create policy training_curricula_insert on training_curricula
  for insert to authenticated
  with check (
    organization_id = current_org_id()
    and (
      public.is_org_admin()
      or exists (
        select 1 from organization_roles orr
        where orr.organization_id = training_curricula.organization_id
          and orr.person_id = public.current_rep_id()
          and orr.role in ('OWNER', 'ADMIN', 'MANAGER')
      )
    )
  );

drop policy if exists training_curricula_update on training_curricula;
create policy training_curricula_update on training_curricula
  for update to authenticated
  using (
    organization_id = current_org_id()
    and (
      public.is_org_admin()
      or exists (
        select 1 from organization_roles orr
        where orr.organization_id = training_curricula.organization_id
          and orr.person_id = public.current_rep_id()
          and orr.role in ('OWNER', 'ADMIN', 'MANAGER')
      )
    )
  )
  with check (
    organization_id = current_org_id()
    and (
      public.is_org_admin()
      or exists (
        select 1 from organization_roles orr
        where orr.organization_id = training_curricula.organization_id
          and orr.person_id = public.current_rep_id()
          and orr.role in ('OWNER', 'ADMIN', 'MANAGER')
      )
    )
  );

drop policy if exists training_curricula_delete on training_curricula;
create policy training_curricula_delete on training_curricula
  for delete to authenticated
  using (
    organization_id = current_org_id()
    and (
      public.is_org_admin()
      or exists (
        select 1 from organization_roles orr
        where orr.organization_id = training_curricula.organization_id
          and orr.person_id = public.current_rep_id()
          and orr.role in ('OWNER', 'ADMIN', 'MANAGER')
      )
    )
  );

drop policy if exists training_curriculum_days_select on training_curriculum_days;
create policy training_curriculum_days_select on training_curriculum_days
  for select to authenticated
  using (
    exists (
      select 1 from training_curricula c
      where c.id = training_curriculum_days.curriculum_id
        and c.organization_id = current_org_id()
    )
  );

drop policy if exists training_curriculum_days_insert on training_curriculum_days;
create policy training_curriculum_days_insert on training_curriculum_days
  for insert to authenticated
  with check (
    exists (
      select 1 from training_curricula c
      where c.id = training_curriculum_days.curriculum_id
        and c.organization_id = current_org_id()
        and (
          public.is_org_admin()
          or exists (
            select 1 from organization_roles orr
            where orr.organization_id = c.organization_id
              and orr.person_id = public.current_rep_id()
              and orr.role in ('OWNER', 'ADMIN', 'MANAGER')
          )
        )
    )
  );

drop policy if exists training_curriculum_days_update on training_curriculum_days;
create policy training_curriculum_days_update on training_curriculum_days
  for update to authenticated
  using (
    exists (
      select 1 from training_curricula c
      where c.id = training_curriculum_days.curriculum_id
        and c.organization_id = current_org_id()
        and (
          public.is_org_admin()
          or exists (
            select 1 from organization_roles orr
            where orr.organization_id = c.organization_id
              and orr.person_id = public.current_rep_id()
              and orr.role in ('OWNER', 'ADMIN', 'MANAGER')
          )
        )
    )
  )
  with check (
    exists (
      select 1 from training_curricula c
      where c.id = training_curriculum_days.curriculum_id
        and c.organization_id = current_org_id()
    )
  );

drop policy if exists training_curriculum_days_delete on training_curriculum_days;
create policy training_curriculum_days_delete on training_curriculum_days
  for delete to authenticated
  using (
    exists (
      select 1 from training_curricula c
      where c.id = training_curriculum_days.curriculum_id
        and c.organization_id = current_org_id()
        and (
          public.is_org_admin()
          or exists (
            select 1 from organization_roles orr
            where orr.organization_id = c.organization_id
              and orr.person_id = public.current_rep_id()
              and orr.role in ('OWNER', 'ADMIN', 'MANAGER')
          )
        )
    )
  );

drop policy if exists training_curriculum_exercises_select on training_curriculum_exercises;
create policy training_curriculum_exercises_select on training_curriculum_exercises
  for select to authenticated
  using (
    exists (
      select 1 from training_curricula c
      where c.id = training_curriculum_exercises.curriculum_id
        and c.organization_id = current_org_id()
    )
  );

drop policy if exists training_curriculum_exercises_insert on training_curriculum_exercises;
create policy training_curriculum_exercises_insert on training_curriculum_exercises
  for insert to authenticated
  with check (
    exists (
      select 1 from training_curricula c
      where c.id = training_curriculum_exercises.curriculum_id
        and c.organization_id = current_org_id()
        and (
          public.is_org_admin()
          or exists (
            select 1 from organization_roles orr
            where orr.organization_id = c.organization_id
              and orr.person_id = public.current_rep_id()
              and orr.role in ('OWNER', 'ADMIN', 'MANAGER')
          )
        )
    )
  );

drop policy if exists training_curriculum_exercises_update on training_curriculum_exercises;
create policy training_curriculum_exercises_update on training_curriculum_exercises
  for update to authenticated
  using (
    exists (
      select 1 from training_curricula c
      where c.id = training_curriculum_exercises.curriculum_id
        and c.organization_id = current_org_id()
        and (
          public.is_org_admin()
          or exists (
            select 1 from organization_roles orr
            where orr.organization_id = c.organization_id
              and orr.person_id = public.current_rep_id()
              and orr.role in ('OWNER', 'ADMIN', 'MANAGER')
          )
        )
    )
  )
  with check (
    exists (
      select 1 from training_curricula c
      where c.id = training_curriculum_exercises.curriculum_id
        and c.organization_id = current_org_id()
    )
  );

drop policy if exists training_curriculum_exercises_delete on training_curriculum_exercises;
create policy training_curriculum_exercises_delete on training_curriculum_exercises
  for delete to authenticated
  using (
    exists (
      select 1 from training_curricula c
      where c.id = training_curriculum_exercises.curriculum_id
        and c.organization_id = current_org_id()
        and (
          public.is_org_admin()
          or exists (
            select 1 from organization_roles orr
            where orr.organization_id = c.organization_id
              and orr.person_id = public.current_rep_id()
              and orr.role in ('OWNER', 'ADMIN', 'MANAGER')
          )
        )
    )
  );

comment on table training_curricula is
  'Versioned per-org BD onboarding curriculum. Exactly one published version per key; drafts and archived versions are working state.';
comment on table training_curriculum_exercises is
  'Exercise content keyed by a stable text id (d1-e1) so trainee progress survives content edits and new versions.';

-- ============================================================================
-- Seed: the approved static curriculum as published version 1, for every org.
--
-- Idempotent: the (org, key) shell is inserted only when absent, and days /
-- exercises are copied only when the shell is new. Content mirrors
-- src/lib/training/curriculum.ts (the source of truth for v1).
-- ============================================================================

insert into training_curricula
  (organization_id, key, version, status, title, summary, published_at)
select
  o.id,
  'bd-onboarding',
  1,
  'published',
  'BD onboarding',
  'Eight days, grounded in the actual Relay workflows.',
  now()
from organizations o
where not exists (
  select 1 from training_curricula c
  where c.organization_id = o.id and c.key = 'bd-onboarding'
);

insert into training_curriculum_days
  (curriculum_id, day, title, summary, skills, duration_minutes, position)
select c.id, v.day, v.title, v.summary, v.skills, v.duration, v.position
from training_curricula c
cross join (values
  (1, 'Company, services and Relay', 'Who Breakthrough Pulse is, what we actually build, and how Relay runs the week.', '["positioning","product knowledge"]'::jsonb, 45, 1),
  (2, 'Ideal customers and prospect research', 'Who buys, what signals demand, and how to research a company without inventing facts.', '["buyer intent","research"]'::jsonb, 60, 2),
  (3, 'LinkedIn profile and outreach', 'Set up a credible profile and send a personalised connection request.', '["profile","connection requests"]'::jsonb, 50, 3),
  (4, 'Conversations, objections and follow-ups', 'Read intent, handle the three common objections, and time the next touch.', '["intent","objections","follow-up timing"]'::jsonb, 60, 4),
  (5, 'Upwork qualification and proposals', 'Score a job, match the right developer, and prepare a human-reviewed proposal.', '["upwork scoring","profile match","proposals"]'::jsonb, 60, 5),
  (6, 'Meetings, negotiation and closing', 'Prepare for a discovery call, handle budget questions, and agree the next step.', '["discovery calls","negotiation"]'::jsonb, 55, 6),
  (7, 'Pipeline ownership and daily execution', 'Run Today, trust the queue, and keep the pipeline honest.', '["pipeline hygiene","daily execution"]'::jsonb, 45, 7),
  (8, 'Practical assessment', 'A scored, manager-reviewed assessment across the whole workflow.', '["assessment"]'::jsonb, 90, 8)
) as v(day, title, summary, skills, duration, position)
where c.key = 'bd-onboarding' and c.version = 1
  and not exists (
    select 1 from training_curriculum_days d where d.curriculum_id = c.id and d.day = v.day
  );

insert into training_curriculum_exercises
  (id, curriculum_id, day_id, kind, prompt, expected_points, rubric, position, status)
select v.id, c.id, d.id, v.kind, v.prompt, v.expected_points, '[]'::jsonb, v.position, 'published'
from training_curricula c
cross join (values
  (1, 'd1-e1', 'reading', 'Read the approved company capabilities. Write, in your own words, the one sentence you would use to describe us to a founder — no revenue or customer-count claims.', '["Names custom software, product operations tooling and creator tooling","No invented metrics or named-client claims"]'::jsonb, 1),
  (1, 'd1-e2', 'quiz', 'A lead says they need a mobile app and an internal dashboard. Which approved capabilities are relevant, and which product would you mention first?', '["Custom software development","Relay only if the internal-operations angle is raised","Clipdesk only for a creator/content need"]'::jsonb, 2),
  (1, 'd1-e3', 'practice', 'Open Relay and find your assigned profile, today’s targets and the next action. Screenshot or note where each lives.', '["Profile and channel","Target lanes","Next action"]'::jsonb, 3),
  (2, 'd2-e1', 'reading', 'Review the buyer-intent signals Relay scores. List the difference between an explicit buyer, a strategic prospect and an indirect hiring signal.', '["Explicit buyer states a need","Strategic prospect is a fit but silent","Hiring signal is not a software budget"]'::jsonb, 1),
  (2, 'd2-e2', 'scenario', 'You have a prospect: a seed-stage fintech hiring two React developers and posting about a new checkout product. What is evidence, what is hypothesis, and what would you never claim?', '["Evidence: public post and job ad","Hypothesis: checkout rebuild","Never claim a budget or a signed intent"]'::jsonb, 2),
  (2, 'd2-e3', 'practice', 'Run one saved discovery search and write the provenance note for the best candidate: source, freshness, and why we are relevant.', '["Source link","Discovered date","Relevance reason"]'::jsonb, 3),
  (3, 'd3-e1', 'reading', 'What makes a connection request credible? List the three things it must never do.', '["Relevant to the recipient","Short and specific","No pitch, no fake personalisation"]'::jsonb, 1),
  (3, 'd3-e2', 'practice', 'Write a connection request to a Head of Engineering at a target company. Have it reviewed against the banned-phrase list.', '["Under the length limit","One specific reason","No banned phrases"]'::jsonb, 2),
  (3, 'd3-e3', 'scenario', 'The prospect accepts but does not reply. What do you do next, and when?', '["Wait the follow-up window","Send one value-led follow-up","Log the outcome"]'::jsonb, 3),
  (4, 'd4-e1', 'reading', 'Summarise the difference between a reply that is interested, not-now and not-interested-in-service.', '["Interested asks or agrees","Not-now gives a timing reason","Not-interested closes the service angle only"]'::jsonb, 1),
  (4, 'd4-e2', 'scenario', 'A prospect says “we already have a dev shop”. Write the reply. What permission and relationship angle do you protect?', '["No confrontation","Acknowledge the incumbent","Offer a no-pressure technical second opinion"]'::jsonb, 2),
  (4, 'd4-e3', 'practice', 'In Relay, record a real or synthetic reply, then read the recommended next action and its reason.', '["Reply stored","Next action matches the intent","Reason is evidence-based"]'::jsonb, 3),
  (5, 'd5-e1', 'reading', 'Explain why the job score and the profile match are separate numbers.', '["Job score is the opportunity","Profile match is the sender fit","Neither changes the other"]'::jsonb, 1),
  (5, 'd5-e2', 'practice', 'Open an Upwork job, run the profile match, and choose the best developer with one reason from the ranking.', '["Best profile named","Reason is a ranking reason","Connects cost noted"]'::jsonb, 2),
  (5, 'd5-e3', 'scenario', 'A job has a strong budget but 40 proposals and a vague scope. Pursue, review or skip — and why?', '["Competition and clarity risk","Decision with reasoning","No invented client facts"]'::jsonb, 3),
  (6, 'd6-e1', 'reading', 'List the four discovery questions that reveal budget, timeline, decision process and technical constraint.', '["Open, non-leading","Budget range","Timeline","Who decides"]'::jsonb, 1),
  (6, 'd6-e2', 'scenario', 'The client asks for a fixed price before scope is clear. Write your response.', '["No invented number","Ask for the decision criteria","Propose a scoped next step"]'::jsonb, 2),
  (6, 'd6-e3', 'practice', 'Write a meeting summary that separates what the client said from what you inferred.', '["Client statements verbatim","Inferences labelled","One next action with an owner"]'::jsonb, 3),
  (7, 'd7-e1', 'reading', 'What does Relay prioritise first, and why?', '["Replies first","Then due follow-ups","Then fresh research"]'::jsonb, 1),
  (7, 'd7-e2', 'practice', 'Complete three real actions from Today and record the outcome of each.', '["Action completed","Outcome recorded","Next action updated"]'::jsonb, 2),
  (7, 'd7-e3', 'quiz', 'A lead is suppressed. What must every surface do?', '["Never build outreach","Keep it readable","Respect opt-out"]'::jsonb, 3),
  (8, 'd8-e1', 'assessment', 'End-to-end: take a synthetic brief from discovery to a qualified opportunity with a next action.', '["Evidence preserved","Score explained","Next action realistic"]'::jsonb, 1),
  (8, 'd8-e2', 'assessment', 'Write a personalised first message and a follow-up for the same opportunity.', '["Personalised with evidence","Human and specific","Follow-up timed"]'::jsonb, 2),
  (8, 'd8-e3', 'assessment', 'Manager review: present your pipeline, your weakest stage and your plan for week one.', '["Honest pipeline","Weakness named","Week-one plan"]'::jsonb, 3)
) as v(day, id, kind, prompt, expected_points, position)
join training_curriculum_days d on d.curriculum_id = c.id and d.day = v.day
where c.key = 'bd-onboarding' and c.version = 1
  and not exists (
    select 1 from training_curriculum_exercises e
    where e.curriculum_id = c.id and e.id = v.id
  );
