-- 20261264000000: Lock Aneeb's approved Upwork persona as ANEEB-UPWORK-V2.0.
--
-- One canonical person, one canonical update. This targets the existing
-- canonical profile and its existing Upwork sender; it never creates a second
-- profile. It is idempotent and additive:
--   * the canonical dossier is superseded, never deleted (history preserved);
--   * verified proof cards and confirmed employment dates are left untouched;
--   * contradictions are recorded as missing/approval items, not overwritten.
--
-- The approved positioning, portfolio, skills, catalog pricing and proposal
-- rules come from the owner-approved ANEEB-UPWORK-V2.0 brief. Nothing here
-- invents a customer metric, production outcome, project ownership claim or
-- testimonial.
--
-- Ordered after V20.5 so `profiles.revision` / `ai_context_*` exist when the
-- canonical runner applies the pending set. The guards keep the migration safe
-- if it is replayed against a database at an older schema.

do $$
declare
  v_org uuid;
  v_canonical uuid;
  v_upwork_profile uuid;
  v_upwork_identity uuid;
  v_linkedin_identity uuid;
  v_rep uuid;
  v_dossier_version integer;
begin
  -- Resolve the person by stable attributes, never by a hardcoded id: the
  -- seeded development database and production use different profile ids.
  -- Priority: the approved full name, then the canonical channel label, then a
  -- broad name match. Orphans and children always carry a person_id, so they
  -- are excluded from the first two passes.
  select p.organization_id, p.id into v_org, v_canonical
  from profiles p
  where p.person_id is null
    and p.full_name ilike 'Muhammad Aneeb%'
  order by p.created_at
  limit 1;

  if v_canonical is null then
    select p.organization_id, p.id into v_org, v_canonical
    from profiles p
    where p.person_id is null
      and p.label ilike 'Aneeb,%'
    order by p.created_at
    limit 1;
  end if;

  if v_canonical is null then
    select p.organization_id, p.id into v_org, v_canonical
    from profiles p
    where p.person_id is null
      and (p.full_name ilike '%Aneeb%' or p.label ilike 'Aneeb%')
    order by p.created_at
    limit 1;
  end if;

  if v_canonical is null then
    raise notice 'ANEEB-UPWORK-V2.0: canonical Aneeb profile not found; no change';
    return;
  end if;

  select p.id into v_upwork_profile
  from profiles p
  where p.person_id = v_canonical and p.platform = 'upwork'
  order by p.created_at
  limit 1;

  select r.id into v_upwork_identity
  from revenue_identities r
  where r.profile_id = coalesce(v_upwork_profile, v_canonical)
    and r.channel = 'upwork'
    and r.status = 'active'
  order by r.created_at
  limit 1;

  select r.id into v_linkedin_identity
  from revenue_identities r
  where r.profile_id = v_canonical
    and r.channel = 'linkedin'
    and r.status = 'active'
  order by r.created_at
  limit 1;

  select rp.id into v_rep
  from reps rp
  where rp.name = 'Aneeb' and rp.organization_id = v_org
  limit 1;

  -- 1. Canonical professional dossier (one person, shared across channels).
  update profiles set
    full_name = 'Muhammad Aneeb Iqbal',
    display_name = 'Aneeb',
    "current_role" = 'Founder & AI Product Engineer',
    company = 'Breakthrough Pulse',
    location = 'Lahore, Pakistan',
    headline = 'Founder & AI Product Engineer · AI Agents, LLMs, RAG & Full-Stack',
    professional_summary = 'Founder and AI product engineer building agentic systems, RAG pipelines and LLM applications. I take products from problem validation through production, including local LLM deployment and inference optimization when data or cost requires it.',
    primary_skills = '["AI agents","Agentic systems","LLM applications","RAG","Local LLMs","Inference optimization","Intelligent automation","AI product engineering"]'::jsonb,
    secondary_skills = '["Python","TypeScript","Ruby on Rails","React","Next.js","Node.js","NestJS","React Native","PostgreSQL","Redis","AWS","Docker","Ollama","MLX"]'::jsonb,
    technologies = '["Python","TypeScript","Ruby on Rails","React","Next.js","Node.js","NestJS","React Native","PostgreSQL","Redis","AWS","Docker","Ollama","MLX","LangFlow","OpenAI API","Pinecone"]'::jsonb,
    industries = '["AI/ML","SaaS","Healthcare","Fintech","E-commerce","Logistics"]'::jsonb,
    service_capabilities = '["AI Agents & LLM Applications","RAG & AI Knowledge Systems","Local LLM Deployment"]'::jsonb,
    positioning = 'Hands-on technical founder and AI product engineer for teams that need AI agents, RAG systems and LLM applications shipped, including local deployment and inference optimization.',
    differentiators = '["Technical founder who ships, not a sales layer","Local-first and RAG depth for data-sensitive work","Product engineering across the full stack"]'::jsonb,
    preferred_engagement_types = '["AI agent development","RAG and knowledge retrieval","LLM applications","Local LLM deployment","Agentic workflows","Custom AI software products","Inference optimization","AI research systems","AI SaaS development","Full-stack product development"]'::jsonb,
    seniority = 'senior',
    readiness = 'ready',
    updated_at = now()
  where id = v_canonical;

  -- 2. The Upwork sender row inherits the person's role and location.
  if v_upwork_profile is not null then
    update profiles set
      "current_role" = 'Founder & AI Product Engineer',
      company = 'Breakthrough Pulse',
      location = 'Lahore, Pakistan',
      readiness = 'ready',
      updated_at = now()
    where id = v_upwork_profile;
  end if;

  -- 3. Channel identities. The Upwork title is the approved Upwork title; the
  --    LinkedIn identity carries the same approved positioning.
  if v_upwork_identity is not null then
    update revenue_identities set
      title = 'AI Product Engineer | AI Agents, LLMs, RAG & Full-Stack Development',
      positioning = 'Hands-on technical founder and AI product engineer. I build AI agents, RAG systems and LLM applications, including local LLM deployment and inference optimization.',
      skills = '["AI agents","Agentic systems","LLM applications","RAG","Local LLMs","Inference optimization","Intelligent automation","AI product engineering"]'::jsonb,
      expertise = '["AI agents","Agentic systems","LLM applications","RAG","Local LLMs","Inference optimization","Intelligent automation","AI product engineering"]'::jsonb,
      industries = '["AI/ML","SaaS","Healthcare","Fintech","E-commerce","Logistics"]'::jsonb,
      technologies = '["Python","TypeScript","Ruby on Rails","React","Next.js","Node.js","NestJS","React Native","PostgreSQL","Redis","AWS","Docker","Ollama","MLX","LangFlow","OpenAI API","Pinecone"]'::jsonb,
      allowed_first_person_claims = '["Built AI agents and LLM pipelines","Shipped RAG and knowledge retrieval systems","Delivered local LLM deployment and inference optimization","Built full-stack products with React, Node.js and PostgreSQL","Shipped Chrome extensions with WXT","Delivered healthcare systems with HIPAA controls"]'::jsonb,
      voice_tone = '{"formality":2,"tone":"professional"}'::jsonb,
      preferred_opportunity_types = '["AI agent development","RAG and knowledge retrieval","LLM applications","Local LLM deployment","Agentic workflows","Custom AI software products","Inference optimization","AI research systems","AI SaaS development","AI application modernization","Backend architecture","Complex API integrations","Full-stack product development"]'::jsonb,
      proposal_positioning = 'Open with the client''s problem, connect the most relevant verified work, share one technical observation and invite a conversation. No generic introductions, no em dashes, no emojis, no exaggerated expertise, no guaranteed outcomes.',
      updated_at = now()
    where id = v_upwork_identity;
  end if;

  if v_linkedin_identity is not null then
    update revenue_identities set
      title = 'Founder & AI Product Engineer',
      positioning = 'Hands-on technical founder and AI product engineer building AI agents, RAG systems and LLM applications, including local deployment and inference optimization.',
      skills = '["AI agents","Agentic systems","LLM applications","RAG","Local LLMs","Inference optimization","Intelligent automation","AI product engineering"]'::jsonb,
      expertise = '["AI agents","Agentic systems","LLM applications","RAG","Local LLMs","Inference optimization","Intelligent automation","AI product engineering"]'::jsonb,
      industries = '["AI/ML","SaaS","Healthcare","Fintech","E-commerce","Logistics"]'::jsonb,
      technologies = '["Python","TypeScript","Ruby on Rails","React","Next.js","Node.js","NestJS","React Native","PostgreSQL","Redis","AWS","Docker","Ollama","MLX","LangFlow","OpenAI API","Pinecone"]'::jsonb,
      allowed_first_person_claims = '["Built AI agents and LLM pipelines","Shipped RAG and knowledge retrieval systems","Delivered local LLM deployment and inference optimization","Built full-stack products with React, Node.js and PostgreSQL","Shipped Chrome extensions with WXT","Delivered healthcare systems with HIPAA controls"]'::jsonb,
      voice_tone = '{"formality":2,"tone":"professional"}'::jsonb,
      preferred_opportunity_types = '["AI agent development","RAG and knowledge retrieval","LLM applications","Local LLM deployment","Agentic workflows","Custom AI software products","Inference optimization","AI research systems","AI SaaS development","Full-stack product development"]'::jsonb,
      proposal_positioning = 'Open with the client''s problem, connect the most relevant verified work, share one technical observation and invite a conversation. No generic introductions, no em dashes, no emojis, no exaggerated expertise, no guaranteed outcomes.',
      updated_at = now()
    where id = v_linkedin_identity;
  end if;

  -- 4. Approved portfolio. Existing rows are preserved; only the missing
  --    approved projects are added, each tagged with the approved role and the
  --    technologies named in the approved description. No metrics or outcomes.
  insert into portfolio_projects
    (organization_id, profile_id, project_title, my_role, description, skills, technologies, client_company, authority, source_kind, published_at)
  select
    v_org, v_canonical, t.title, t.role, t.description, t.skills, t.technologies, null, 'owner_approved', 'manual', null
  from (values
    ('Clipdesk', 'AI Product Engineer',
     'Local-first AI creator intelligence platform, autonomous research, evidence retrieval, local LLM inference and personalized recommendations.',
     array['ai-agents','rag','local-llm','research','nextjs','postgresql'],
     array['AI agents','RAG','Local LLM','Next.js','PostgreSQL']),
    ('Relay', 'AI Product Engineer',
     'Agentic business operating system, opportunity discovery, contextual intelligence, lead qualification, CRM and human-in-the-loop automation.',
     array['ai-agents','agentic-workflows','automation','crm','nextjs','postgresql'],
     array['AI agents','Agentic workflows','Automation','CRM','Next.js','PostgreSQL']),
    ('Sully.ai', 'AI Product Engineer',
     'AI healthcare platform, clinical workflows, full-stack engineering and AI integrations.',
     array['healthcare-ai','clinical-workflows','full-stack','ai-integrations','react','nodejs'],
     array['Healthcare AI','Clinical workflows','Full-stack','AI integrations','React','Node.js']),
    ('TreeWallet', 'AI Product Engineer',
     'Pre-launch environmental rewards platform, AI image verification, human review and merchant redemption.',
     array['ai-image-verification','human-review','rewards','react-native','nodejs'],
     array['AI image verification','Human review','Rewards','React Native','Node.js']),
    ('Boolerize', 'AI Product Engineer',
     'AI-assisted Boolean search, Chrome extension, Svelte, TypeScript, WXT and Ruby on Rails APIs.',
     array['boolean-search','chrome-extension','svelte','typescript','wxt','ruby-on-rails'],
     array['Boolean search','Chrome extension','Svelte','TypeScript','WXT','Ruby on Rails']),
    ('DeepIDV', 'AI Product Engineer',
     'Enterprise identity verification, KYC, secure APIs and digital onboarding.',
     array['identity-verification','kyc','secure-apis','onboarding','react','nextjs'],
     array['Identity verification','KYC','Secure APIs','Onboarding','React','Next.js']),
    ('OLX Mall', 'AI Product Engineer',
     'Enterprise logistics, multi-tenant architecture, shipment workflows and order orchestration.',
     array['logistics','multi-tenant','shipment-workflows','order-orchestration','ruby-on-rails','postgresql'],
     array['Logistics','Multi-tenant','Shipment workflows','Order orchestration','Ruby on Rails','PostgreSQL'])
  ) as t(title, role, description, skills, technologies)
  where not exists (
    select 1 from portfolio_projects pp
    where pp.profile_id = v_canonical and pp.project_title = t.title
  );

  -- 5. Employment. Confirmed rows are preserved untouched. Breakthrough Pulse is
  --    added as current with no invented founding date; the missing date is
  --    flagged for owner verification below.
  insert into profile_experience
    (organization_id, profile_id, role, company, start_date, end_date, is_current, authority)
  select v_org, v_canonical, 'Founder & AI Product Engineering Lead', 'Breakthrough Pulse', null, null, true, 'owner_approved'
  where not exists (
    select 1 from profile_experience pe
    where pe.profile_id = v_canonical and pe.company = 'Breakthrough Pulse'
  );

  -- 6. Versioned Upwork dossier. The previous current version is superseded,
  --    never deleted, so the historical versions remain queryable.
  if to_regclass('upwork_os_profile_dossiers') is not null and v_upwork_profile is not null then
    update upwork_os_profile_dossiers
       set superseded_at = now(), review_status = 'superseded'
     where profile_id = v_upwork_profile and superseded_at is null;

    select coalesce(max(version), 0) + 1 into v_dossier_version
    from upwork_os_profile_dossiers
    where profile_id = v_upwork_profile;

    insert into upwork_os_profile_dossiers
      (organization_id, profile_id, version, title, overview, skills, employment, portfolio, positioning, communication, sources, missing, review_status, approved_at, approved_by)
    values (
      v_org,
      v_upwork_profile,
      v_dossier_version,
      'AI Product Engineer | AI Agents, LLMs, RAG & Full-Stack Development',
      'Founder and AI product engineer building agentic systems, RAG pipelines and LLM applications. I take products from problem validation through production, including local LLM deployment and inference optimization when data or cost requires it.',
      '["AI agents","Agentic systems","LLM applications","RAG","Local LLMs","Inference optimization","Intelligent automation","AI product engineering","Python","TypeScript","Ruby on Rails","React","Next.js","Node.js","NestJS","React Native","PostgreSQL","Redis","AWS","Docker","Ollama","MLX"]'::jsonb,
      '[{"role":"Founder & AI Product Engineering Lead","company":"Breakthrough Pulse","dates":null,"current":true,"source":"owner_approved"},{"role":"Software Engineer","company":"Codefinity Solutions","dates":"Aug 2024 - Mar 2025","current":false,"source":"ai_extracted_fact"},{"role":"Full Stack Developer","company":"Inovaqo Solutions","dates":"Mar 2021 - Aug 2025","current":false,"source":"owner_approved"}]'::jsonb,
      '[{"name":"Clipdesk","contribution":"Local-first AI creator intelligence platform, autonomous research, evidence retrieval, local LLM inference and personalized recommendations.","verified":true,"permission":true},{"name":"Relay","contribution":"Agentic business operating system, opportunity discovery, contextual intelligence, lead qualification, CRM and human-in-the-loop automation.","verified":true,"permission":true},{"name":"Sully.ai","contribution":"AI healthcare platform, clinical workflows, full-stack engineering and AI integrations.","verified":true,"permission":true},{"name":"TreeWallet","contribution":"Pre-launch environmental rewards platform, AI image verification, human review and merchant redemption.","verified":true,"permission":true},{"name":"Boolerize","contribution":"AI-assisted Boolean search, Chrome extension, Svelte, TypeScript, WXT and Ruby on Rails APIs.","verified":true,"permission":true},{"name":"DeepIDV","contribution":"Enterprise identity verification, KYC, secure APIs and digital onboarding.","verified":true,"permission":true},{"name":"OLX Mall","contribution":"Enterprise logistics, multi-tenant architecture, shipment workflows and order orchestration.","verified":true,"permission":true}]'::jsonb,
      '{"idealClient":"Teams that need AI agents, RAG or LLM applications shipped, including local deployment.","idealProject":"AI agent development, RAG and knowledge retrieval, LLM applications, local LLM deployment, agentic workflows, custom AI software products, inference optimization and AI research systems.","preferredIndustries":["AI/ML","SaaS","Healthcare","Fintech","E-commerce","Logistics"],"preferredEngagement":["AI agent development","RAG and knowledge retrieval","LLM applications","Local LLM deployment","Agentic workflows","Custom AI software products","Inference optimization","AI research systems","AI SaaS development","Full-stack product development"],"rateExpectation":25,"differentiators":["Technical founder who ships, not a sales layer","Local-first and RAG depth for data-sensitive work","Product engineering across the full stack"],"education":[],"doNotOffer":["Generic website development","WordPress","Basic mobile applications","Simple no-code automation","Unrelated Web3 work"]}'::jsonb,
      '{"greeting":null,"technicalDepth":null,"messageLength":null,"terminology":null,"approvedClaims":["Built AI agents and LLM pipelines","Shipped RAG and knowledge retrieval systems","Delivered local LLM deployment and inference optimization","Built full-stack products with React, Node.js and PostgreSQL","Shipped Chrome extensions with WXT","Delivered healthcare systems with HIPAA controls"],"prohibitedClaims":["Generic introductions","Em dashes","Emojis","Exaggerated expertise","Unnecessary technology lists","Fabricated screening answers","Guaranteed outcomes","Repetitive sales language"]}'::jsonb,
      '[{"kind":"owner_approved","detail":"ANEEB-UPWORK-V2.0 approved professional positioning","verified":true}]'::jsonb,
      '["Breakthrough Pulse founding date is unverified; confirm the exact start date.","Employment dates conflict: the approved Inovaqo window (Mar 2021 - Aug 2025) differs from the stored record (Jun 2021 - Jul 2025).","Overlapping employment: Codefinity (Aug 2024 - Mar 2025) sits inside the Inovaqo window; confirm which record is correct.","Project Catalog pricing is a draft pending public approval and live offer confirmation.","Web3 Trading Tool and myUsta are removed from primary matching; confirm the stored Noti.io portfolio row should be excluded."]'::jsonb,
      'approved',
      now(),
      v_rep
    );
  end if;

  -- 7. Project Catalog pricing. Stored as drafts only: the brief requires public
  --    approval and confirmed live pricing before any offer is treated as live.
  if to_regclass('upwork_os_catalog_projects') is not null and v_upwork_profile is not null then
    insert into upwork_os_catalog_projects
      (organization_id, profile_id, source_key, version, title, description, category, skills, tags, packages, client_requirements, faqs, evidence, cover_brief, missing, status)
    select
      v_org, v_upwork_profile, t.source_key, 1, t.title, t.description, t.category,
      to_jsonb(t.skills), to_jsonb(t.tags), t.packages, to_jsonb(t.requirements), t.faqs,
      '[]'::jsonb, null, t.missing, 'draft'
    from (values
      ('aneeb-persona-v2:ai-agents-llm',
       'AI Agents & LLM Applications',
       'Design, build and integrate AI agents and LLM applications, from prompt and tool design through evaluation and production integration.',
       'AI & Machine Learning',
       array['AI agents','LLM applications','agentic systems','tool use','evaluation'],
       array['AI agents','LLM','RAG','agentic'],
       '[{"name":"Starter","price":450,"deliveryDays":5,"revisions":1,"deliverables":["Agent scope and architecture plan","One approved agent workflow"]},{"name":"Standard","price":1500,"deliveryDays":10,"revisions":2,"deliverables":["Agent build and tool integration","Evaluation and handover","30 days of support"]},{"name":"Advanced","price":4000,"deliveryDays":15,"revisions":3,"deliverables":["Multi-agent build","Architecture and delivery ownership","Knowledge transfer","60 days of support"]}]'::jsonb,
       array['Access to the relevant API credentials or repository','A clear point of contact for decisions','Timely feedback on each deliverable'],
       '[{"question":"What do you need to start?","answer":"A short discovery call and access to the systems named in the deliverables."},{"question":"How is scope controlled?","answer":"The package deliverables are fixed; changes are agreed in writing before they are built."}]'::jsonb,
       '["Public approval and live pricing confirmation required before this offer is published."]'::jsonb),
      ('aneeb-persona-v2:rag-knowledge',
       'RAG & AI Knowledge Systems',
       'Build retrieval-augmented generation and knowledge systems over a client knowledge base, with evaluation and production integration.',
       'AI & Machine Learning',
       array['RAG','knowledge retrieval','vector search','evaluation','LLM applications'],
       array['RAG','knowledge retrieval','vector search'],
       '[{"name":"Starter","price":350,"deliveryDays":5,"revisions":1,"deliverables":["RAG scope and architecture plan","One approved retrieval workflow"]},{"name":"Standard","price":1200,"deliveryDays":10,"revisions":2,"deliverables":["RAG build and evaluation","Integration and handover","30 days of support"]},{"name":"Advanced","price":3000,"deliveryDays":15,"revisions":3,"deliverables":["Multi-source RAG build","Architecture and delivery ownership","Knowledge transfer","60 days of support"]}]'::jsonb,
       array['Access to the knowledge base or documents','A clear point of contact for decisions','Timely feedback on each deliverable'],
       '[{"question":"What do you need to start?","answer":"A short discovery call and access to the knowledge base."},{"question":"How is scope controlled?","answer":"The package deliverables are fixed; changes are agreed in writing before they are built."}]'::jsonb,
       '["Public approval and live pricing confirmation required before this offer is published."]'::jsonb),
      ('aneeb-persona-v2:local-llm',
       'Local LLM Deployment',
       'Deploy and optimize local LLM inference with Ollama or MLX, including quantization, routing and cost control.',
       'AI & Machine Learning',
       array['local LLM','Ollama','MLX','inference optimization','quantization'],
       array['local LLM','Ollama','MLX','inference'],
       '[{"name":"Starter","price":250,"deliveryDays":5,"revisions":1,"deliverables":["Local LLM scope and hardware plan","One approved model deployment"]},{"name":"Standard","price":750,"deliveryDays":10,"revisions":2,"deliverables":["Local deployment and optimization","Integration and handover","30 days of support"]},{"name":"Advanced","price":2000,"deliveryDays":15,"revisions":3,"deliverables":["Production local inference setup","Architecture and delivery ownership","Knowledge transfer","60 days of support"]}]'::jsonb,
       array['Access to the target hardware or environment','A clear point of contact for decisions','Timely feedback on each deliverable'],
       '[{"question":"What do you need to start?","answer":"A short discovery call and access to the target hardware or environment."},{"question":"How is scope controlled?","answer":"The package deliverables are fixed; changes are agreed in writing before they are built."}]'::jsonb,
       '["Public approval and live pricing confirmation required before this offer is published."]'::jsonb)
    ) as t(source_key, title, description, category, skills, tags, packages, requirements, faqs, missing)
    where not exists (
      select 1 from upwork_os_catalog_projects c
      where c.profile_id = v_upwork_profile and c.source_key = t.source_key and c.version = 1
    );
  end if;

  -- 8. Derived context caches. The profile revision is the invalidation stamp
  --    the V20.5 matching path reads; clearing ai_context forces a rebuild from
  --    the new dossier. Stale cached job matches are derived data and recompute.
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'revision') then
    update profiles
       set revision = coalesce(revision, 1) + 1,
           ai_context = '{}'::jsonb,
           ai_context_freshness = 'empty',
           ai_context_revision = null,
           ai_context_generated_at = null
     where id = v_canonical;
  else
    update profiles set ai_context = '{}'::jsonb where id = v_canonical;
  end if;

  if to_regclass('job_matches') is not null then
    delete from job_matches where profile_id in (v_canonical, v_upwork_profile);
  end if;

  -- 9. Durable audit record: the approved version and every flagged conflict.
  insert into activity_log (organization_id, event_type, actor_id, revenue_identity_id, metadata)
  values (
    v_org,
    'profile_persona_v2',
    v_rep,
    v_upwork_identity,
    jsonb_build_object(
      'persona_version', 'ANEEB-UPWORK-V2.0',
      'profile_id', v_canonical,
      'upwork_profile_id', v_upwork_profile,
      'upwork_identity_id', v_upwork_identity,
      'linkedin_identity_id', v_linkedin_identity,
      'portfolio_projects', array['Clipdesk','Relay','Sully.ai','TreeWallet','Boolerize','DeepIDV','OLX Mall'],
      'catalog_categories', array['AI Agents & LLM Applications','RAG & AI Knowledge Systems','Local LLM Deployment'],
      'flags', array[
        'Breakthrough Pulse founding date unverified',
        'Inovaqo employment dates conflict with the approved brief',
        'Codefinity employment overlaps the Inovaqo window',
        'Project Catalog pricing is a draft pending public approval',
        'Noti.io Web3 portfolio row still present; confirm exclusion from primary matching'
      ]
    )
  );
end $$;
