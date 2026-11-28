/**
 * Persona fixtures for the editorial evaluation suite.
 *
 * Exactly the eight profession keys the research layer owns. Each profile has
 * approved facts a post is allowed to claim: at least one real-sounding metric
 * and one firsthand project. `topicsToAvoid` are subjects the persona must not
 * post about; `audience` is who the post is written for.
 */
import type { ApprovedFacts } from '@/lib/content/editorial/evidence'
import type { PersonaProfile } from '@/lib/content/editorial/persona'

export const PROFESSION_FIXTURES: Record<PersonaProfile['key'], PersonaProfile> = {
  'software-engineer': {
    key: 'software-engineer',
    role: 'Staff Software Engineer',
    seniority: 'staff',
    audience: 'software engineers and engineering managers',
    topicsToAvoid: ['runway math', 'employer branding', 'stock options explained'],
    approvedFacts: [
      { text: 'Rebuilt the deploy pipeline last quarter.', provenance: 'self_reported' },
      { text: 'The old script took 40 minutes per deploy and failed silently.', provenance: 'measured' },
      { text: 'We measured the new path at 6 minutes per deploy.', provenance: 'measured' },
      { text: 'Cut the migration run from 3 hours to 20 minutes.', provenance: 'measured' },
      { text: 'Removed 12 unused services from the cluster.', provenance: 'self_reported' },
      { text: 'The old runbook had 14 pages and nobody could find the rollback step.', provenance: 'self_reported' },
      { text: 'We replaced it with a one-page checklist and a scripted rollback.', provenance: 'self_reported' },
      { text: 'The first real incident after the change took 20 minutes to resolve.', provenance: 'measured' },
    ],
  },
  founder: {
    key: 'founder',
    role: 'Seed-stage Founder',
    seniority: 'founder',
    audience: 'founders and early-stage operators',
    topicsToAvoid: ['Kubernetes tuning', 'pull request etiquette', 'database indexing'],
    approvedFacts: [
      { text: 'Bootstrapped the company to 40 paying customers.', provenance: 'self_reported' },
      { text: 'Closed a $1.2M pre-seed round in March.', provenance: 'self_reported' },
      { text: 'Churn fell from 8% to 3% after the onboarding redesign.', provenance: 'measured' },
      { text: 'Grew weekly active users from 500 to 2,000 in six months.', provenance: 'measured' },
      { text: 'We hired the first three engineers in the first year.', provenance: 'self_reported' },
      { text: 'The round took six weeks from first call to signed term sheet.', provenance: 'self_reported' },
    ],
  },
  hr: {
    key: 'hr',
    role: 'Head of People',
    seniority: 'head of people',
    audience: 'HR leaders and people ops teams',
    topicsToAvoid: ['deployment pipelines', 'code review', 'container orchestration'],
    approvedFacts: [
      { text: 'Cut voluntary attrition from 18% to 11% in one year.', provenance: 'measured' },
      { text: 'Reduced time-to-fill from 45 days to 28 days.', provenance: 'measured' },
      { text: 'Launched a manager training program for 12 team leads.', provenance: 'self_reported' },
      { text: 'Negotiated a 15% reduction in benefits premiums.', provenance: 'self_reported' },
      { text: 'We measured the promotion rate rising from 10% to 24%.', provenance: 'measured' },
      { text: 'We ran a request for proposal with three carriers.', provenance: 'self_reported' },
      { text: 'We measured the premium dropping from $180 to $140 per employee per month.', provenance: 'measured' },
    ],
  },
  recruiting: {
    key: 'recruiting',
    role: 'Senior Technical Recruiter',
    seniority: 'senior',
    audience: 'recruiters and talent acquisition leads',
    topicsToAvoid: ['benefits administration', 'payroll compliance', 'performance review calibration'],
    approvedFacts: [
      { text: 'We filled 23 engineering roles last year.', provenance: 'self_reported' },
      { text: 'Cut the interview loop from five rounds to three.', provenance: 'self_reported' },
      { text: 'Lifted offer acceptance from 62% to 81%.', provenance: 'measured' },
      { text: 'Sourced 40% of hires from passive outreach.', provenance: 'measured' },
    ],
  },
  marketing: {
    key: 'marketing',
    role: 'Demand Generation Lead',
    seniority: 'lead',
    audience: 'marketers and growth operators',
    topicsToAvoid: ['database migrations', 'on-call rotations', 'compiler design'],
    approvedFacts: [
      { text: 'Grew marketing qualified leads 34% year over year.', provenance: 'measured' },
      { text: 'Cut cost per acquisition from $86 to $54.', provenance: 'measured' },
      { text: 'Launched a webinar program that produced 1,200 registrations.', provenance: 'self_reported' },
      { text: 'Lifted email click-through from 2.1% to 3.8%.', provenance: 'measured' },
      { text: 'We measured cost per lead falling from $22 to $9.', provenance: 'measured' },
    ],
  },
  product: {
    key: 'product',
    role: 'Group Product Manager',
    seniority: 'group',
    audience: 'product managers and product teams',
    topicsToAvoid: ['recruiting outreach', 'ad creative testing', 'wireframe tools'],
    approvedFacts: [
      { text: 'We shipped the onboarding revamp that lifted activation from 21% to 34%.', provenance: 'measured' },
      { text: 'Cut the roadmap from 14 committed themes to 4.', provenance: 'self_reported' },
      { text: 'Ran 30 user interviews before writing the spec.', provenance: 'self_reported' },
      { text: 'Removed 40% of the settings page without a support ticket spike.', provenance: 'measured' },
    ],
  },
  design: {
    key: 'design',
    role: 'Staff Product Designer',
    seniority: 'staff',
    audience: 'product designers and UX researchers',
    topicsToAvoid: ['fundraising decks', 'sales forecasting', 'inventory planning'],
    approvedFacts: [
      { text: 'We redesigned the checkout flow and lifted completion from 68% to 81%.', provenance: 'measured' },
      { text: 'Cut the design system from 400 components to 120.', provenance: 'self_reported' },
      { text: 'Ran 16 usability sessions on the new navigation.', provenance: 'self_reported' },
      { text: 'Shortened the empty-state copy from 18 words to 6.', provenance: 'measured' },
    ],
  },
  writer: {
    key: 'writer',
    role: 'Newsletter Writer',
    seniority: 'senior',
    audience: 'writers, editors and newsletter operators',
    topicsToAvoid: ['deploy pipelines', 'applicant tracking systems', 'ad spend'],
    approvedFacts: [
      { text: 'Grew the newsletter from 800 to 5,000 subscribers in nine months.', provenance: 'measured' },
      { text: 'Cut the draft turnaround from four days to one.', provenance: 'self_reported' },
      { text: 'Published 42 issues with a 48% average open rate.', provenance: 'measured' },
      { text: 'We killed the weekly roundup and replaced it with one long essay.', provenance: 'self_reported' },
    ],
  },
}

export const PROFESSION_KEYS: PersonaProfile['key'][] = Object.keys(PROFESSION_FIXTURES) as PersonaProfile['key'][]

export function approvedFactsFor(profession: PersonaProfile['key']): ApprovedFacts {
  return PROFESSION_FIXTURES[profession].approvedFacts
}
