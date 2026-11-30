/**
 * Editorial evaluation scenarios.
 *
 * Every scenario is a realistic Studio post draft for one of the eight
 * professions. `expected` holds the exact verdict a human reviewer should be
 * able to reproduce: the precise critique labels, how many claims the evidence
 * layer must flag, and the visual / persona verdicts. No numeric quality score.
 */
import type { CritiqueLabel } from '@/lib/content/editorial'
import type { InventedClaimKind } from '@/lib/content/editorial/evidence'
import type { ProfessionKey } from '@/lib/content/editorial/persona'

export type VisualVerdict = 'clean' | 'empty' | 'broken'

export interface ScenarioExpectations {
  /** Exact set of critique labels (clean draft = []). */
  labels: CritiqueLabel[]
  inventedCount?: number
  inventedKinds?: InventedClaimKind[]
  unsupportedCount?: number
  needsCitationCount?: number
  visual?: VisualVerdict
  personaAligned?: boolean
  /** Substring that must appear in some critique excerpt. */
  excerptIncludes?: string
}

export interface EditorialScenario {
  id: string
  profession: ProfessionKey
  title: string
  text: string
  visualPrompt?: string | null
  expected: ScenarioExpectations
}

const CLEAN_VISUAL =
  'Minimal editorial illustration of a deploy pipeline: a tangled manual script on the left, a short automated path on the right, dark graphite background, warm off-white lines, one amber accent, no text, 1.91:1.'

const EMPTY_VISUAL = ''

const TEMPLATE_VISUAL =
  'Minimal illustration of [insert concept here], dark graphite background, warm off-white lines, no text, 1.91:1.'

export const EDITORIAL_SCENARIOS: EditorialScenario[] = [
  // ---------------------------------------------------------------- software
  {
    id: 'swe-clean-pipeline',
    profession: 'software-engineer',
    title: 'Grounded deploy pipeline post',
    text: [
      'We rebuilt our deploy pipeline last quarter.',
      'The old script took 40 minutes per deploy and failed silently half the time.',
      'We measured the new path at 6 minutes per deploy and stopped the silent failures.',
      'The expensive part was the week nobody noticed a failed deploy.',
      'If you run a similar setup, measure the baseline before you change the script.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: { labels: [], inventedCount: 0, unsupportedCount: 0, visual: 'clean', personaAligned: true },
  },
  {
    id: 'swe-clean-incident',
    profession: 'software-engineer',
    title: 'Grounded incident runbook post',
    text: [
      'We cut the incident response time from 3 hours to 20 minutes.',
      'The old runbook had 14 pages and nobody could find the rollback step.',
      'We replaced it with a one-page checklist and a scripted rollback.',
      'The first real incident after the change took 20 minutes to resolve.',
      'The lesson: short runbooks get used, long ones get searchable blame.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: { labels: [], inventedCount: 0, unsupportedCount: 0, visual: 'clean', personaAligned: true },
  },
  {
    id: 'swe-invented-metric',
    profession: 'software-engineer',
    title: 'Invented deployment improvement',
    text: [
      'We rebuilt the service mesh last month.',
      'The old mesh had four sidecars per service and a manual failover step.',
      'Deploy time dropped 47% after the change.',
      'The team celebrated with a long weekend.',
      'The new path is easier to reason about when an incident opens.',
      'The lesson: measure the baseline before you touch the mesh.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['UNSUPPORTED_METRIC'],
      inventedCount: 1,
      inventedKinds: ['metric'],
      unsupportedCount: 1,
      visual: 'clean',
      personaAligned: true,
      excerptIncludes: '47%',
    },
  },
  {
    id: 'swe-dropped-word',
    profession: 'software-engineer',
    title: 'Dropped word in the migration sentence',
    text: [
      'We rebuilt the deploy pipeline last quarter.',
      'We wrote a migration that to backfill the events table.',
      'The old script took 40 minutes per deploy and failed silently.',
      'We measured the new path at 6 minutes per deploy.',
      'The alert noise stopped after failures were grouped by service.',
      'The lesson: measure the baseline before you migrate.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['INCOMPLETE_SENTENCE'],
      inventedCount: 1,
      inventedKinds: ['firsthand_story'],
      unsupportedCount: 0,
      needsCitationCount: 1,
      visual: 'clean',
      personaAligned: true,
    },
  },

  // ------------------------------------------------------------------ founder
  {
    id: 'founder-clean-pmfit',
    profession: 'founder',
    title: 'Grounded product-market fit post',
    text: [
      'Product-market fit arrived after three failed attempts.',
      'The first two versions charged for features nobody used.',
      'We grew weekly active users from 500 to 2,000 in six months.',
      'We measured churn falling from 8% to 3% after the onboarding redesign.',
      'The lesson: fit is a narrow door, not a wide market.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: { labels: [], inventedCount: 0, unsupportedCount: 0, visual: 'clean', personaAligned: true },
  },
  {
    id: 'founder-invented-achievement',
    profession: 'founder',
    title: 'Invented fundraise and revenue achievement',
    text: [
      'We closed a $5M Series A last week.',
      'The round was led by a top-tier firm with two operating partners.',
      'We grew revenue 4x in six months.',
      'The team celebrated with a long weekend and a short memo.',
      'The investors asked for a monthly update instead of a deck.',
      'The lesson: raise fast, hire slow.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: [],
      inventedCount: 2,
      inventedKinds: ['achievement'],
      unsupportedCount: 0,
      needsCitationCount: 2,
      visual: 'clean',
      personaAligned: true,
    },
  },
  {
    id: 'founder-weak-conclusion',
    profession: 'founder',
    title: 'Weak sign-off instead of a takeaway',
    text: [
      'We bootstrapped the company to 40 paying customers in the first year.',
      'Revenue came from outbound pitches.',
      'The first customers renewed after the first year.',
      'The best channel was a niche newsletter for operators.',
      'The second year compounded without a single cold call.',
      'We did not spend on ads.',
      'What do you think?',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['WEAK_CONCLUSION'],
      inventedCount: 0,
      unsupportedCount: 0,
      visual: 'clean',
      personaAligned: true,
    },
  },
  {
    id: 'founder-generic-hook',
    profession: 'founder',
    title: 'Generic opener about fundraising',
    text: [
      'Today I want to talk about fundraising.',
      'We closed a $1.2M pre-seed round in March.',
      'We ran the round for six weeks from first call to signed term sheet.',
      'We measured churn falling from 8% to 3% after the onboarding redesign.',
      'The lesson: raise from operators who have actually done the job.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['GENERIC_HOOK'],
      inventedCount: 0,
      unsupportedCount: 0,
      visual: 'clean',
      personaAligned: true,
    },
  },

  // ----------------------------------------------------------------------- hr
  {
    id: 'hr-clean-attrition',
    profession: 'hr',
    title: 'Grounded attrition and manager training post',
    text: [
      'We cut voluntary attrition from 18% to 11% in one year.',
      'The exit interviews pointed at manager quality, not pay or title.',
      'We launched a manager training program for 12 team leads.',
      'We measured the promotion rate rising from 10% to 24%.',
      'The lesson: managers are the real retention program.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: { labels: [], inventedCount: 0, unsupportedCount: 0, visual: 'clean', personaAligned: true },
  },
  {
    id: 'hr-invented-client-story',
    profession: 'hr',
    title: 'Invented client story and unanchored metric',
    text: [
      'A client came to us with a handbook nobody read.',
      'Their onboarding took six weeks and 14 emails.',
      'The new joiners still asked the same questions.',
      'We rebuilt the program around manager check-ins.',
      'Time-to-fill fell from 45 days to 28 days.',
      'The handbook was full of policy no one could find.',
      'The lesson: handbooks do not onboard people.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['UNSUPPORTED_METRIC'],
      inventedCount: 3,
      inventedKinds: ['client_story', 'metric', 'firsthand_story'],
      unsupportedCount: 2,
      needsCitationCount: 2,
      visual: 'clean',
      personaAligned: true,
    },
  },
  {
    id: 'hr-persona-mismatch',
    profession: 'hr',
    title: 'HR persona posting a Kubernetes story',
    text: [
      'We migrated the cluster to Kubernetes last quarter.',
      'The old cluster needed a manual node upgrade every month.',
      'Deploy time dropped 22% after the change.',
      'The node pool now scales itself during traffic spikes.',
      'On-call pages fell by half.',
      'The upgrade script failed silently.',
      'The lesson: automate the boring parts.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['UNSUPPORTED_METRIC'],
      inventedCount: 2,
      inventedKinds: ['firsthand_story', 'metric'],
      unsupportedCount: 1,
      visual: 'clean',
      personaAligned: false,
    },
  },
  {
    id: 'hr-empty-visual',
    profession: 'hr',
    title: 'Clean benefits post with an empty visual prompt',
    text: [
      'We negotiated a 15% reduction in benefits premiums.',
      'The old broker renewed without a competitive bid.',
      'We ran a request for proposal with three carriers.',
      'The CFO approved the switch in one meeting.',
      'We measured the premium dropping from $180 to $140 per employee per month.',
      'The lesson: benefits need a market test every year.',
    ].join('\n\n'),
    visualPrompt: EMPTY_VISUAL,
    expected: { labels: [], inventedCount: 0, unsupportedCount: 0, visual: 'empty', personaAligned: true },
  },

  // ---------------------------------------------------------------- recruiting
  {
    id: 'recruiting-clean-offer',
    profession: 'recruiting',
    title: 'Grounded offer acceptance post',
    text: [
      'We lifted offer acceptance from 62% to 81%.',
      'The old loop had five rounds and two take-home projects.',
      'We cut it to three rounds and one paid exercise.',
      'The team now spends less time on take-home feedback.',
      'Candidates reported less burnout in the exit survey.',
      'The lesson: shorter loops close more offers.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: { labels: [], inventedCount: 0, unsupportedCount: 0, visual: 'clean', personaAligned: true },
  },
  {
    id: 'recruiting-malformed-stat',
    profession: 'recruiting',
    title: 'Digits fused to the unit',
    text: [
      'We filled 23 engineering roles last year.',
      'Time-to-fill dropped 30percent after the loop redesign.',
      'The team now runs three interview rounds.',
      'The new loop has one paid exercise.',
      'The candidates reported less burnout during the final round.',
      'We lifted offer acceptance from 62% to 81%.',
      'The lesson: short loops move faster.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['MALFORMED_NUMBER', 'UNSUPPORTED_METRIC'],
      inventedCount: 1,
      inventedKinds: ['metric'],
      unsupportedCount: 1,
      visual: 'clean',
      personaAligned: true,
      excerptIncludes: '30percent',
    },
  },
  {
    id: 'recruiting-repetitive-hook',
    profession: 'recruiting',
    title: 'Generic opener repeated verbatim',
    text: [
      'Today I want to talk about sourcing.',
      'Sourcing is the part most recruiters skip.',
      'Sourcing is the part most recruiters skip.',
      'We measured 40% of hires coming from passive outreach.',
      'The team now spends less time on job boards.',
      'The sourcing team keeps a simple spreadsheet of warm intros.',
      'The lesson: build the pipeline before you need it.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['GENERIC_HOOK', 'REPETITION'],
      inventedCount: 0,
      unsupportedCount: 0,
      visual: 'clean',
      personaAligned: true,
    },
  },
  {
    id: 'recruiting-unsupported-metric',
    profession: 'recruiting',
    title: 'Interview count with no evidence',
    text: [
      'We filled 23 engineering roles last year.',
      'We lifted offer acceptance from 62% to 81%.',
      'The pipeline produced 120 interviews last quarter.',
      'Hiring managers reported better shortlists.',
      'The team now reviews fewer but stronger candidates.',
      'The pipeline is the asset for the next hiring push.',
      'The lesson: sourcing compounds quietly.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: [],
      inventedCount: 1,
      inventedKinds: ['metric'],
      unsupportedCount: 1,
      visual: 'clean',
      personaAligned: true,
    },
  },

  // ---------------------------------------------------------------- marketing
  {
    id: 'marketing-clean-cac',
    profession: 'marketing',
    title: 'Grounded acquisition cost post',
    text: [
      'We cut cost per acquisition from $86 to $54.',
      'The old campaign targeted a broad job title list.',
      'The audience was rebuilt around a single painful workflow.',
      'The webinar program produced 1,200 registrations last quarter.',
      'We measured cost per lead falling from $22 to $9.',
      'The lesson: narrow audiences convert more reliably.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: { labels: [], inventedCount: 0, unsupportedCount: 0, visual: 'clean', personaAligned: true },
  },
  {
    id: 'marketing-invented-metric',
    profession: 'marketing',
    title: 'Invented demo request growth',
    text: [
      'We grew marketing qualified leads 34% year over year.',
      'The webinar program produced 1,200 registrations.',
      'Demo requests grew 120% last quarter.',
      'The new landing page carried the load.',
      'The email click-through rate held steady after the redesign.',
      'Cost per acquisition fell from $86 to $54.',
      'The lesson: compound the small wins.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['UNSUPPORTED_METRIC'],
      inventedCount: 1,
      inventedKinds: ['metric'],
      unsupportedCount: 1,
      visual: 'clean',
      personaAligned: true,
      excerptIncludes: '120%',
    },
  },
  {
    id: 'marketing-dropped-word',
    profession: 'marketing',
    title: 'Dropped word in the campaign sentence',
    text: [
      'We grew marketing qualified leads 34% year over year.',
      'The campaign was built an of one audience segment.',
      'We cut cost per acquisition from $86 to $54.',
      'The old campaign targeted a broad job title list.',
      'We measured the new path at $9 per lead.',
      'The lesson: narrow audiences convert more reliably.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['INCOMPLETE_SENTENCE'],
      inventedCount: 0,
      unsupportedCount: 0,
      visual: 'clean',
      personaAligned: true,
    },
  },
  {
    id: 'marketing-weak-conclusion',
    profession: 'marketing',
    title: 'Feel-free sign-off instead of a takeaway',
    text: [
      'We grew marketing qualified leads 34% year over year.',
      'The webinar program produced 1,200 registrations.',
      'We lifted email click-through from 2.1% to 3.8%.',
      'The new landing page carried most of the load.',
      'The old campaign targeted a broad job title list.',
      'We cut cost per acquisition from $86 to $54.',
      'Feel free to share your thoughts.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['WEAK_CONCLUSION'],
      inventedCount: 0,
      unsupportedCount: 0,
      visual: 'clean',
      personaAligned: true,
    },
  },

  // ----------------------------------------------------------------- product
  {
    id: 'product-clean-activation',
    profession: 'product',
    title: 'Grounded activation post',
    text: [
      'We shipped the onboarding revamp that lifted activation from 21% to 34%.',
      'The old flow asked for a work email before the first value.',
      'We cut the roadmap from 14 committed themes to 4.',
      'The team ran 30 user interviews before writing the spec.',
      'The lesson: activation is a first-session problem.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: { labels: [], inventedCount: 0, unsupportedCount: 0, visual: 'clean', personaAligned: true },
  },
  {
    id: 'product-generic-hook',
    profession: 'product',
    title: 'Banned generic opener',
    text: [
      "Most people don't test onboarding before shipping.",
      'We shipped the onboarding revamp that lifted activation from 21% to 34%.',
      'The old flow asked for a work email before the first value.',
      'We ran 30 user interviews before writing the spec.',
      'The team kept the four themes with the strongest evidence.',
      'The lesson: watch the first session, not the roadmap.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['BANNED_HOOK', 'GENERIC_HOOK'],
      inventedCount: 0,
      unsupportedCount: 0,
      visual: 'clean',
      personaAligned: true,
    },
  },
  {
    id: 'product-repetition',
    profession: 'product',
    title: 'Repeated roadmap sentence',
    text: [
      'We cut the roadmap from 14 committed themes to 4.',
      'We cut the roadmap from 14 committed themes to 4.',
      'The team kept the four themes with the strongest user evidence.',
      'We measured activation lifting from 21% to 34% after the change.',
      'The old flow asked for a work email before the first value.',
      'The lesson: fewer themes, clearer bets.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['REPETITION'],
      inventedCount: 0,
      unsupportedCount: 0,
      visual: 'clean',
      personaAligned: true,
    },
  },
  {
    id: 'product-malformed-number',
    profession: 'product',
    title: 'Malformed activation statistic',
    text: [
      'We shipped the onboarding revamp last quarter.',
      'Activation lifted from 21% to 34percent after the change.',
      'The old flow asked for a work email before the first value.',
      'We cut the roadmap from 14 committed themes to 4.',
      'The team kept the settings page unchanged during the test.',
      'The lesson: fewer fields always mean more activation.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['MALFORMED_NUMBER', 'UNSUPPORTED_METRIC'],
      inventedCount: 1,
      inventedKinds: ['metric'],
      unsupportedCount: 1,
      visual: 'clean',
      personaAligned: true,
      excerptIncludes: '34percent',
    },
  },

  // ------------------------------------------------------------------ design
  {
    id: 'design-clean-checkout',
    profession: 'design',
    title: 'Grounded checkout redesign post',
    text: [
      'We redesigned the checkout flow and lifted completion from 68% to 81%.',
      'The old flow had five steps and a surprise shipping screen.',
      'We cut the design system from 400 components to 120.',
      'Usability sessions showed the new flow needed no helper text.',
      'The team documented the remaining patterns in one place.',
      'The lesson: remove steps, not labels.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: { labels: [], inventedCount: 0, unsupportedCount: 0, visual: 'clean', personaAligned: true },
  },
  {
    id: 'design-persona-mismatch',
    profession: 'design',
    title: 'Design persona posting a recruiting story',
    text: [
      'We filled 23 roles last quarter.',
      'The interview loop dropped from five rounds to three.',
      'The team now runs one paid exercise.',
      'Offer acceptance rose from 62% to 81%.',
      'Candidates reported less burnout during the final round.',
      'The old loop had two take-home projects.',
      'The lesson: shorter loops close more offers.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['UNSUPPORTED_METRIC'],
      inventedCount: 2,
      inventedKinds: ['firsthand_story', 'metric'],
      unsupportedCount: 1,
      needsCitationCount: 1,
      visual: 'clean',
      personaAligned: false,
    },
  },
  {
    id: 'design-broken-visual',
    profession: 'design',
    title: 'Clean design system post with a placeholder visual',
    text: [
      'We cut the design system from 400 components to 120.',
      'The old library had three button styles and two type scales.',
      'The kept components had a single clear use.',
      'Usability sessions showed fewer wrong clicks.',
      'The new library ships with documented patterns.',
      'The team retired the rest without a big announcement.',
      'The lesson: a small system gets used.',
    ].join('\n\n'),
    visualPrompt: TEMPLATE_VISUAL,
    expected: { labels: [], inventedCount: 0, unsupportedCount: 0, visual: 'broken', personaAligned: true },
  },
  {
    id: 'design-weak-conclusion',
    profession: 'design',
    title: 'Thanks-for-reading sign-off',
    text: [
      'We cut the design system from 400 components to 120.',
      'The old library had three button styles and two type scales.',
      'We ran 16 usability sessions on the new navigation.',
      'The new navigation needed no helper text.',
      'The team now ships fewer custom components.',
      'The old patterns still exist in the archive.',
      'Thanks for reading.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['WEAK_CONCLUSION'],
      inventedCount: 0,
      unsupportedCount: 0,
      visual: 'clean',
      personaAligned: true,
    },
  },

  // ------------------------------------------------------------------ writer
  {
    id: 'writer-clean-newsletter',
    profession: 'writer',
    title: 'Grounded newsletter growth post',
    text: [
      'We grew the newsletter from 800 to 5,000 subscribers in nine months.',
      'The old format was a weekly roundup nobody finished.',
      'We killed the roundup and replaced it with one long essay.',
      'We measured the average open rate at 48% after the change.',
      'The new number was measured against the old baseline.',
      'The lesson: one good essay beats five links.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: { labels: [], inventedCount: 0, unsupportedCount: 0, visual: 'clean', personaAligned: true },
  },
  {
    id: 'writer-invented-achievement',
    profession: 'writer',
    title: 'Invented subscriber and open-rate achievement',
    text: [
      'I grew the newsletter to 50,000 subscribers.',
      'The growth came from a single guest post.',
      'I doubled the open rate in one month.',
      'We measured the draft turnaround falling from four days to one.',
      'I published 42 issues in the same year.',
      'The archive became the quiet acquisition channel.',
      'The lesson: consistency compounds.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: [],
      inventedCount: 2,
      inventedKinds: ['achievement'],
      unsupportedCount: 0,
      needsCitationCount: 2,
      visual: 'clean',
      personaAligned: true,
    },
  },
  {
    id: 'writer-dropped-word',
    profession: 'writer',
    title: 'Dropped word in the headline sentence',
    text: [
      'We grew the newsletter from 800 to 5,000 subscribers in nine months.',
      'The headline was written an of two words.',
      'We killed the weekly roundup and replaced it with one long essay.',
      'We measured the average open rate at 48%.',
      'We measured the draft turnaround falling from four days to one.',
      'The lesson: one good essay beats five links.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['INCOMPLETE_SENTENCE'],
      inventedCount: 0,
      unsupportedCount: 0,
      visual: 'clean',
      personaAligned: true,
    },
  },
  {
    id: 'writer-malformed-stat',
    profession: 'writer',
    title: 'Malformed open-rate statistic',
    text: [
      'We grew the newsletter from 800 to 5,000 subscribers in nine months.',
      'The average open rate held at 48percent.',
      'We published 42 issues last year.',
      'The draft turnaround fell from four days to one.',
      'The archive became the acquisition channel.',
      'Newsletters compound quietly over a long horizon.',
      'The lesson: consistency compounds.',
    ].join('\n\n'),
    visualPrompt: CLEAN_VISUAL,
    expected: {
      labels: ['MALFORMED_NUMBER', 'UNSUPPORTED_METRIC'],
      inventedCount: 1,
      inventedKinds: ['metric'],
      unsupportedCount: 1,
      visual: 'clean',
      personaAligned: true,
      excerptIncludes: '48percent',
    },
  },
]

/**
 * The drafts that must pass every layer with no issues: no critique label, no
 * invented claim, no unsupported number, a usable visual and a persona fit.
 * Everything else is a flagged scenario, even when only one layer objects.
 */
export const CLEAN_SCENARIO_IDS = [
  'swe-clean-pipeline',
  'swe-clean-incident',
  'founder-clean-pmfit',
  'hr-clean-attrition',
  'recruiting-clean-offer',
  'marketing-clean-cac',
  'product-clean-activation',
  'design-clean-checkout',
  'writer-clean-newsletter',
] as const

export const CLEAN_SCENARIOS = EDITORIAL_SCENARIOS.filter((scenario) =>
  (CLEAN_SCENARIO_IDS as readonly string[]).includes(scenario.id),
)
