# ANEEB-UPWORK-V2.0 — approved persona and version comparison

Status: **approved persona locked; database migration prepared and validated.
Production apply is owner-gated** (needs the owner DDL credential and the
authorized deploy). No production row was written from this network.

- Persona version: `ANEEB-UPWORK-V2.0`
- Canonical migration: `supabase/migrations/20261264000000_v21_aneeb_upwork_persona_v2.sql`
- Compile-time lock: `src/lib/upwork-os/persona-versions.ts`
- Validation: `tests/aneeb-persona-v2.test.ts` (12 checks)
- Target: the existing canonical profile and its existing Upwork sender. No
  duplicate profile is created.

## 1. Current (V1) → approved (V2.0)

"Current" is the last verified canonical read (retired Neon snapshot
`2026-11-13`; the live production apply is pending). Values in **bold** are the
approved V2.0 replacements.

| Domain | Current (V1) | Approved (V2.0) |
|---|---|---|
| Full name | Muhammad Aneeb | **Muhammad Aneeb Iqbal** |
| Role | `neondb_owner` (cutover artifact), company Inovaqo Solutions | **Founder & AI Product Engineer**, company **Breakthrough Pulse** |
| Location | Lahore, Pakistan | Lahore, Pakistan (unchanged) |
| Headline | I take stuck software to production · Breakthrough Pulse · AI, US/EU | **Founder & AI Product Engineer · AI Agents, LLMs, RAG & Full-Stack** |
| Upwork title | empty on the Upwork identity | **AI Product Engineer \| AI Agents, LLMs, RAG & Full-Stack Development** |
| Hourly rate | not stored on the dossier | **$25** |
| Primary skills | React, Node.js, API Development, UI/UX, System Integration | **AI agents, agentic systems, LLM applications, RAG, local LLMs, inference optimization, intelligent automation, AI product engineering** |
| Secondary skills | project management, agile, planning, leadership | **Python, TypeScript, Ruby on Rails, React, Next.js, Node.js, NestJS, React Native, PostgreSQL, Redis, AWS, Docker, Ollama, MLX** |
| Industries | healthcare, fintech, blockchain | **AI/ML, SaaS, Healthcare, Fintech, E-commerce, Logistics** |
| Positioning | Founder building products to production. React, Next.js, Firebase, AI agents, marketplaces. | **Hands-on technical founder and AI product engineer for teams that need AI agents, RAG systems and LLM applications shipped, including local deployment and inference optimization.** |
| Preferred work | Architecture, Product, Firebase | **P0: AI agent development, RAG and knowledge retrieval, LLM applications, local LLM deployment, agentic workflows, custom AI software products, inference optimization, AI research systems. P1: AI SaaS, AI application modernization, backend architecture, complex API integrations, full-stack product development.** |
| Excluded work | Web3 listed as an industry and technology | **Generic website development, WordPress, basic mobile applications, simple no-code automation, unrelated Web3 work** |

## 2. Portfolio

Current stored projects: Accessed, CloudLens, KYP, Noti.io (Web3), BlueSkyHunter,
Sully.ai, NimbleFi. The approved portfolio is seven projects. Existing verified
rows are preserved; the missing approved rows are added with `authority =
owner_approved` and no invented metric, outcome or testimonial.

| Project | Approved contribution | Use for |
|---|---|---|
| Clipdesk | Local-first AI creator intelligence platform, autonomous research, evidence retrieval, local LLM inference, personalized recommendations | local AI, RAG, research |
| Relay | Agentic business operating system, opportunity discovery, contextual intelligence, lead qualification, CRM, human-in-the-loop automation | agentic systems, automation |
| Sully.ai | AI healthcare platform, clinical workflows, full-stack engineering, AI integrations | healthcare AI |
| TreeWallet | Pre-launch environmental rewards platform, AI image verification, human review, merchant redemption | image verification |
| Boolerize | AI-assisted Boolean search, Chrome extension, Svelte, TypeScript, WXT, Ruby on Rails APIs | browser extensions, intelligent search |
| DeepIDV | Enterprise identity verification, KYC, secure APIs, digital onboarding | secure APIs |
| OLX Mall | Enterprise logistics, multi-tenant architecture, shipment workflows, order orchestration | enterprise architecture |

**Removed from primary job-matching intelligence:** Web3 Trading Tool and myUsta
are not declared skills, industries, technologies or preferred opportunity
types in V2.0. The stored `Noti.io - Crypto Sniping Platform` portfolio row is
left in place (verified data is not deleted) and flagged for owner confirmation.

## 3. Employment

Confirmed rows are preserved untouched. Breakthrough Pulse is added as current
with no invented founding date.

| Employer | Role | Dates | State |
|---|---|---|---|
| Breakthrough Pulse | Founder & AI Product Engineering Lead | founding date unverified | added, current |
| Codefinity Solutions | Software Engineer | Aug 2024 – Mar 2025 | preserved (role normalised from "Software Engineer (Part-time)") |
| Inovaqo Solutions | Full Stack Developer | Mar 2021 – Aug 2025 (approved) vs stored Jun 2021 – Jul 2025 | **conflict flagged** |

## 4. Project Catalog pricing

Stored as **drafts** in `upwork_os_catalog_projects`. The brief requires public
approval and confirmed live pricing before any offer is treated as live, so no
catalog row is `approved` or `applied`.

| Category | Starter | Standard | Advanced |
|---|---:|---:|---:|
| AI Agents & LLM Applications | $450 | $1,500 | $4,000 |
| RAG & AI Knowledge Systems | $350 | $1,200 | $3,000 |
| Local LLM Deployment | $250 | $750 | $2,000 |

## 5. Proposal and BD policy (encoded)

- Open with the client's problem, connect the most relevant verified work, share
  one technical observation, invite a conversation.
- Prohibited in proposals: generic introductions, em dashes, emojis,
  exaggerated expertise, unnecessary technology lists, fabricated screening
  answers, guaranteed outcomes, repetitive sales language.
- Screening questions are answered separately; unknown screening-question
  state is preserved.
- Portfolio is matched to the opportunity: Clipdesk for local AI/RAG/research,
  Relay for agentic systems and automation, Sully.ai for healthcare AI,
  TreeWallet for image verification, Boolerize for browser extensions and
  search, DeepIDV for secure APIs, OLX Mall for enterprise architecture.
- No competing applications from multiple internal profiles; no impersonation
  and no credential sharing.

## 6. Conflicts requiring owner approval (not auto-applied)

1. **Breakthrough Pulse founding date** is unverified. The role is added as
   current with no start date until the owner confirms it.
2. **Inovaqo employment dates conflict**: approved Mar 2021 – Aug 2025 vs stored
   Jun 2021 – Jul 2025. The stored dates are preserved.
3. **Overlapping employment**: Codefinity (Aug 2024 – Mar 2025) sits inside the
   Inovaqo window. Preserved; confirm the correct record.
4. **Project Catalog pricing** is a draft pending public approval and live offer
   confirmation.
5. **Noti.io Web3 portfolio row** is still present; confirm it should be
   excluded from primary matching (it is not deleted by the migration).
6. **BD assignments** are unchanged. The brief does not name new assignees, so
   no assignment was invented. Confirm whether Aneeb's Upwork and LinkedIn
   identities should be assigned to a specific BD rep.

## 7. Context caches

- `profiles.revision` is bumped and `ai_context` is cleared so the V20.5
  version-aware matching path recomputes from the new dossier.
- Stale `job_matches` rows for the person are removed; they are derived and
  recompute on demand.
- The previous `upwork_os_profile_dossiers` version is superseded, not deleted.

## 8. Validation

- Migration smoke test against a synthetic canonical profile: canonical fields,
  Upwork identity, seven portfolio projects, Breakthrough Pulse experience,
  dossier v1 approved, three catalog drafts, audit event and revision bump all
  verified; a second apply produced no duplicate portfolio or catalog rows.
- `tests/aneeb-persona-v2.test.ts`: representative AI agent, RAG, local LLM and
  inference-optimization jobs are eligible; WordPress, Web3, basic mobile and
  no-code jobs are not. The generation context carries the approved positioning
  and portfolio and excludes Web3.

## 9. Owner actions

1. Confirm or correct the six conflicts in section 6.
2. Apply the pending migrations with the owner DDL credential
   (`node scripts/apply-migrations.mjs`), then dispatch the authorized deploy.
3. Confirm public approval and live pricing before any Project Catalog offer is
   published.
