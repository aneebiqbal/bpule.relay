/**
 * The researched channel capability library.
 *
 * One source of truth for what a business channel IS: its commercial category,
 * the official documentation that was checked, eligibility, supported account
 * types, the default measurable activities, and the integration restrictions.
 *
 * It is deliberately data-only (no server imports) so the admin workspace, the
 * team surfaces and the rep Today can all read the same registry. Operational
 * configuration lives in `execution_channels` / `execution_activity_definitions`;
 * this file never duplicates stored names, targets or enabled state.
 *
 * `integration: 'manual'` means Relay records human-verified evidence. It is a
 * real workflow, not a missing integration, and it never pretends a provider is
 * connected.
 */

export type ChannelCategory =
  | 'primary_acquisition'
  | 'marketplace'
  | 'inbound_credibility'
  | 'internal_operations'

export type ChannelIntegration = 'manual' | 'relay_native' | 'connected_provider' | 'import_webhook'

export interface ChannelCapabilityActivity {
  key: string
  label: string
  /** Completion unit shown beside the numerator. */
  unit: string
  targetable: boolean
  countingMode: 'unique_verified_event' | 'distinct_prospect' | 'distinct_conversation' | 'completed_task' | 'approved_manual_external'
  evidencePolicy: 'provider_event_id' | 'source_event_id' | 'internal_record' | 'human_confirmation' | 'approved_reference' | 'reviewer_approval'
  effortMinutes: number
}

export interface ChannelCapability {
  /** Stable channel slug (dash separated). */
  slug: string
  /** Value stored in `execution_channels.template`. */
  template: string
  name: string
  category: ChannelCategory
  officialUrl: string
  /** Date the official documentation was last checked. */
  verifiedAt: string
  eligibility: string
  accountTypes: string[]
  integration: ChannelIntegration
  restrictions: string
  /** Internal operations are always available; platforms are opt-in. */
  internal: boolean
  description: string
  activities: ChannelCapabilityActivity[]
}

export const CHANNEL_CATEGORY_LABELS: Record<ChannelCategory, string> = {
  primary_acquisition: 'Primary acquisition',
  marketplace: 'Marketplace',
  inbound_credibility: 'Inbound & credibility',
  internal_operations: 'Internal operations',
}

const ACQUISITION_ACTIVITIES = {
  research: { key: 'prospect_research', label: 'Prospects researched', unit: 'prospect', targetable: true, countingMode: 'distinct_prospect' as const, evidencePolicy: 'internal_record' as const, effortMinutes: 2 },
  contact: { key: 'intro_sent', label: 'Introductions sent', unit: 'introduction', targetable: true, countingMode: 'unique_verified_event' as const, evidencePolicy: 'human_confirmation' as const, effortMinutes: 3 },
  followup: { key: 'followup_sent', label: 'Follow-ups sent', unit: 'follow-up', targetable: true, countingMode: 'unique_verified_event' as const, evidencePolicy: 'human_confirmation' as const, effortMinutes: 2 },
  reply: { key: 'reply_handled', label: 'Replies handled', unit: 'reply', targetable: false, countingMode: 'unique_verified_event' as const, evidencePolicy: 'human_confirmation' as const, effortMinutes: 2 },
}

export const CHANNEL_CAPABILITIES: ChannelCapability[] = [
  {
    slug: 'linkedin',
    template: 'linkedin',
    name: 'LinkedIn',
    category: 'primary_acquisition',
    officialUrl: 'https://www.linkedin.com/help/linkedin',
    verifiedAt: '2026-12-17',
    eligibility: 'A profile identity with a confirmed, accessible account.',
    accountTypes: ['personal_profile', 'recruiter', 'company_page'],
    integration: 'manual',
    restrictions: 'Unofficial automation breaches the LinkedIn User Agreement. Relay records human-verified evidence only.',
    internal: false,
    description: 'LinkedIn outreach through an assigned profile identity.',
    activities: [
      { ...ACQUISITION_ACTIVITIES.contact, key: 'connection_request', label: 'Connection invitations', unit: 'invitation' },
      { ...ACQUISITION_ACTIVITIES.contact, key: 'dm', label: 'Direct messages', unit: 'message', countingMode: 'distinct_conversation' },
      { ...ACQUISITION_ACTIVITIES.followup },
      { ...ACQUISITION_ACTIVITIES.reply, key: 'reply_handled' },
    ],
  },
  {
    slug: 'upwork',
    template: 'upwork',
    name: 'Upwork',
    category: 'primary_acquisition',
    officialUrl: 'https://developers.upwork.com',
    verifiedAt: '2026-12-17',
    eligibility: 'An Upwork freelancer or agency account in good standing.',
    accountTypes: ['freelancer', 'agency'],
    integration: 'connected_provider',
    restrictions: 'The Upwork API requires an authorized OAuth grant. Manual confirmation remains fully usable without it; never store an Upwork password.',
    internal: false,
    description: 'Upwork proposals and applications through an assigned identity.',
    activities: [
      { key: 'application', label: 'Applications submitted', unit: 'application', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 20 },
      { key: 'proposal', label: 'Proposals prepared', unit: 'proposal', targetable: false, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 30 },
      { ...ACQUISITION_ACTIVITIES.followup },
    ],
  },
  {
    slug: 'email',
    template: 'email',
    name: 'Email',
    category: 'primary_acquisition',
    officialUrl: 'https://www.rfc-editor.org/rfc/rfc5322',
    verifiedAt: '2026-12-17',
    eligibility: 'A verified sending address with confirmed access.',
    accountTypes: ['smtp', 'gmail', 'outlook'],
    integration: 'connected_provider',
    restrictions: 'Provider credentials are stored as encrypted OAuth tokens, never as passwords. Manual sending stays available.',
    internal: false,
    description: 'Verified business email outreach and replies.',
    activities: [
      { key: 'email', label: 'Emails sent', unit: 'email', targetable: true, countingMode: 'unique_verified_event', evidencePolicy: 'provider_event_id', effortMinutes: 3 },
      { key: 'followup', label: 'Email follow-ups', unit: 'follow-up', targetable: true, countingMode: 'unique_verified_event', evidencePolicy: 'provider_event_id', effortMinutes: 2 },
      { key: 'email_reply_handled', label: 'Email replies handled', unit: 'reply', targetable: false, countingMode: 'unique_verified_event', evidencePolicy: 'human_confirmation', effortMinutes: 2 },
    ],
  },
  {
    slug: 'direct-apply',
    template: 'direct_apply',
    name: 'Direct Apply',
    category: 'primary_acquisition',
    officialUrl: 'https://www.linkedin.com/jobs/',
    verifiedAt: '2026-12-17',
    eligibility: 'A confirmed employment opportunity and a suitable applicant.',
    accountTypes: ['careers_page', 'job_board', 'approved_feed'],
    integration: 'manual',
    restrictions: 'An employment opportunity is not a company service contract. Relay never submits an application automatically.',
    internal: false,
    description: 'Company careers pages, job boards and approved feeds, applied by a human.',
    activities: [
      { key: 'opportunity_captured', label: 'Opportunities captured', unit: 'opportunity', targetable: true, countingMode: 'distinct_prospect', evidencePolicy: 'internal_record', effortMinutes: 3 },
      { key: 'application_prepared', label: 'Applications prepared', unit: 'application', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 15 },
      { key: 'application_submitted', label: 'Applications confirmed submitted', unit: 'application', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 5 },
      { key: 'reply_handled', label: 'Replies handled', unit: 'reply', targetable: false, countingMode: 'unique_verified_event', evidencePolicy: 'human_confirmation', effortMinutes: 2 },
    ],
  },
  {
    slug: 'easy-apply',
    template: 'easy_apply',
    name: 'Easy Apply',
    category: 'primary_acquisition',
    officialUrl: 'https://www.linkedin.com/jobs/',
    verifiedAt: '2026-12-17',
    eligibility: 'A LinkedIn Easy Apply vacancy the assigned profile can complete.',
    accountTypes: ['personal_profile'],
    integration: 'manual',
    restrictions: 'Distinct from Direct Apply: the one-click connect cost is different, so it is tracked as its own lane.',
    internal: false,
    description: 'LinkedIn Easy Apply submissions through an assigned profile.',
    activities: [
      { key: 'application', label: 'Easy Apply submissions', unit: 'application', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 5 },
      { key: 'opportunity_captured', label: 'Opportunities captured', unit: 'opportunity', targetable: true, countingMode: 'distinct_prospect', evidencePolicy: 'internal_record', effortMinutes: 2 },
    ],
  },
  {
    slug: 'contra',
    template: 'contra',
    name: 'Contra',
    category: 'marketplace',
    officialUrl: 'https://contra.com/',
    verifiedAt: '2026-12-17',
    eligibility: 'An approved Contra independent or agency profile.',
    accountTypes: ['independent', 'agency'],
    integration: 'manual',
    restrictions: 'Contra exposes no public write API. Profile, portfolio and application work is recorded as human-verified evidence.',
    internal: false,
    description: 'Contra profile readiness, applications and client outcomes.',
    activities: [
      { key: 'profile_reviewed', label: 'Profile reviewed', unit: 'review', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 15 },
      { key: 'application_prepared', label: 'Applications prepared', unit: 'application', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 15 },
      { key: 'application_confirmed', label: 'Applications confirmed', unit: 'application', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 5 },
      { key: 'portfolio_project', label: 'Portfolio projects added', unit: 'project', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 30 },
    ],
  },
  {
    slug: 'fiverr',
    template: 'fiverr',
    name: 'Fiverr',
    category: 'marketplace',
    officialUrl: 'https://www.fiverr.com/support/articles/360010451898',
    verifiedAt: '2026-12-17',
    eligibility: 'An approved Fiverr seller account.',
    accountTypes: ['seller'],
    integration: 'manual',
    restrictions: 'Fiverr offers no public seller API. Relay never fabricates impressions, orders or buyer activity, and never automates unauthorized access.',
    internal: false,
    description: 'Fiverr gig research, preparation, optimization and buyer outcomes.',
    activities: [
      { key: 'gig_researched', label: 'Gigs researched', unit: 'gig', targetable: true, countingMode: 'distinct_prospect', evidencePolicy: 'internal_record', effortMinutes: 5 },
      { key: 'gig_prepared', label: 'Gigs prepared', unit: 'gig', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 30 },
      { key: 'gig_optimized', label: 'Gigs optimized', unit: 'gig', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 20 },
      { key: 'buyer_reply_prepared', label: 'Buyer replies prepared', unit: 'reply', targetable: false, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 10 },
    ],
  },
  {
    slug: 'freelancer',
    template: 'freelancer',
    name: 'Freelancer.com',
    category: 'marketplace',
    officialUrl: 'https://developers.freelancer.com',
    verifiedAt: '2026-12-17',
    eligibility: 'A freelancer account in good standing.',
    accountTypes: ['freelancer'],
    integration: 'connected_provider',
    restrictions: 'The Freelancer.com API requires an authorized OAuth grant. Manual confirmation remains fully usable.',
    internal: false,
    description: 'Freelancer.com bids and project work.',
    activities: [
      { ...ACQUISITION_ACTIVITIES.research, key: 'project_researched', label: 'Projects researched', unit: 'project' },
      { key: 'bid_submitted', label: 'Bids submitted', unit: 'bid', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 10 },
      { ...ACQUISITION_ACTIVITIES.followup },
    ],
  },
  {
    slug: 'peopleperhour',
    template: 'peopleperhour',
    name: 'PeoplePerHour',
    category: 'marketplace',
    officialUrl: 'https://www.peopleperhour.com/support',
    verifiedAt: '2026-12-17',
    eligibility: 'An approved PeoplePerHour freelancer account.',
    accountTypes: ['freelancer'],
    integration: 'manual',
    restrictions: 'No public write API; offers and replies are recorded as human-verified evidence.',
    internal: false,
    description: 'PeoplePerHour offers and client work.',
    activities: [
      { ...ACQUISITION_ACTIVITIES.research, key: 'project_researched', label: 'Projects researched', unit: 'project' },
      { key: 'offer_sent', label: 'Offers sent', unit: 'offer', targetable: true, countingMode: 'unique_verified_event', evidencePolicy: 'human_confirmation', effortMinutes: 10 },
      { ...ACQUISITION_ACTIVITIES.followup },
    ],
  },
  {
    slug: 'guru',
    template: 'guru',
    name: 'Guru',
    category: 'marketplace',
    officialUrl: 'https://www.guru.com/d/developers/',
    verifiedAt: '2026-12-17',
    eligibility: 'An approved Guru freelancer account.',
    accountTypes: ['freelancer'],
    integration: 'connected_provider',
    restrictions: 'The Guru API requires an authorized grant. Manual confirmation remains fully usable.',
    internal: false,
    description: 'Guru quotes and freelance work.',
    activities: [
      { ...ACQUISITION_ACTIVITIES.research, key: 'job_researched', label: 'Jobs researched', unit: 'job' },
      { key: 'quote_sent', label: 'Quotes sent', unit: 'quote', targetable: true, countingMode: 'unique_verified_event', evidencePolicy: 'human_confirmation', effortMinutes: 10 },
    ],
  },
  {
    slug: 'toptal',
    template: 'toptal',
    name: 'Toptal',
    category: 'marketplace',
    officialUrl: 'https://www.toptal.com/developers',
    verifiedAt: '2026-12-17',
    eligibility: 'A Toptal-vetted freelancer or agency.',
    accountTypes: ['freelancer', 'agency'],
    integration: 'manual',
    restrictions: 'Toptal engagement is managed off-platform; Relay records the verified outcome, never a fabricated placement.',
    internal: false,
    description: 'Toptal engagement preparation and outcomes.',
    activities: [
      { key: 'profile_optimized', label: 'Profile optimized', unit: 'profile', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 20 },
      { key: 'opportunity_qualified', label: 'Opportunities qualified', unit: 'opportunity', targetable: true, countingMode: 'distinct_prospect', evidencePolicy: 'internal_record', effortMinutes: 3 },
    ],
  },
  {
    slug: 'arc',
    template: 'arc',
    name: 'Arc',
    category: 'marketplace',
    officialUrl: 'https://developers.arc.dev',
    verifiedAt: '2026-12-17',
    eligibility: 'An Arc developer or recruiter account.',
    accountTypes: ['developer', 'recruiter'],
    integration: 'import_webhook',
    restrictions: 'Arc job feeds are read-only and require an authorized key. Never scrape or automate applications.',
    internal: false,
    description: 'Arc remote developer opportunities.',
    activities: [
      { key: 'opportunity_captured', label: 'Opportunities captured', unit: 'opportunity', targetable: true, countingMode: 'distinct_prospect', evidencePolicy: 'internal_record', effortMinutes: 3 },
      { key: 'application_prepared', label: 'Applications prepared', unit: 'application', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 15 },
    ],
  },
  {
    slug: 'lemon-io',
    template: 'lemon_io',
    name: 'Lemon.io',
    category: 'marketplace',
    officialUrl: 'https://lemon.io/',
    verifiedAt: '2026-12-17',
    eligibility: 'A Lemon.io-vetted developer.',
    accountTypes: ['developer'],
    integration: 'manual',
    restrictions: 'No public write API; matching and client outcomes are recorded as human-verified evidence.',
    internal: false,
    description: 'Lemon.io matching and client outcomes.',
    activities: [
      { key: 'profile_optimized', label: 'Profile optimized', unit: 'profile', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 20 },
      { key: 'client_intro', label: 'Client introductions', unit: 'introduction', targetable: true, countingMode: 'unique_verified_event', evidencePolicy: 'human_confirmation', effortMinutes: 5 },
    ],
  },
  {
    slug: 'malt',
    template: 'malt',
    name: 'Malt',
    category: 'marketplace',
    officialUrl: 'https://www.malt.com/',
    verifiedAt: '2026-12-17',
    eligibility: 'An approved Malt freelancer account.',
    accountTypes: ['freelancer'],
    integration: 'manual',
    restrictions: 'No public write API; missions and outcomes are recorded as human-verified evidence.',
    internal: false,
    description: 'Malt missions and freelance outcomes.',
    activities: [
      { ...ACQUISITION_ACTIVITIES.research, key: 'mission_researched', label: 'Missions researched', unit: 'mission' },
      { key: 'proposal_sent', label: 'Proposals sent', unit: 'proposal', targetable: true, countingMode: 'unique_verified_event', evidencePolicy: 'human_confirmation', effortMinutes: 10 },
    ],
  },
  {
    slug: 'referrals',
    template: 'referrals',
    name: 'Referrals',
    category: 'primary_acquisition',
    officialUrl: 'https://relay.bpulse.dev/trust',
    verifiedAt: '2026-12-17',
    eligibility: 'A named referrer and a qualified introduction.',
    accountTypes: ['internal'],
    integration: 'manual',
    restrictions: 'A referral is a relationship, not a channel account. Never auto-contact a referrer.',
    internal: false,
    description: 'Referral relationships and confirmed introductions.',
    activities: [
      { ...ACQUISITION_ACTIVITIES.research, key: 'referrer_researched', label: 'Referrers researched', unit: 'referrer' },
      { key: 'introduction_confirmed', label: 'Introductions confirmed', unit: 'introduction', targetable: true, countingMode: 'unique_verified_event', evidencePolicy: 'human_confirmation', effortMinutes: 5 },
    ],
  },
  {
    slug: 'agency-partnerships',
    template: 'agency',
    name: 'Agency Partnerships',
    category: 'primary_acquisition',
    officialUrl: 'https://relay.bpulse.dev/trust',
    verifiedAt: '2026-12-17',
    eligibility: 'A qualified agency relationship.',
    accountTypes: ['internal'],
    integration: 'manual',
    restrictions: 'Partnership work is recorded evidence, never a fabricated agency record.',
    internal: false,
    description: 'Agency partnership research, proposals and confirmed introductions.',
    activities: [
      { ...ACQUISITION_ACTIVITIES.research, key: 'agency_researched', label: 'Agencies researched', unit: 'agency' },
      { key: 'proposal_prepared', label: 'Collaboration proposals prepared', unit: 'proposal', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 20 },
      { key: 'introduction_confirmed', label: 'Introductions confirmed', unit: 'introduction', targetable: true, countingMode: 'unique_verified_event', evidencePolicy: 'human_confirmation', effortMinutes: 5 },
      { ...ACQUISITION_ACTIVITIES.followup, key: 'partnership_followup', label: 'Partnership follow-ups', unit: 'follow-up' },
      { key: 'meeting_prepared', label: 'Partnership meetings prepared', unit: 'meeting', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 15 },
    ],
  },
  {
    slug: 'linkedin-company',
    template: 'linkedin_company',
    name: 'LinkedIn Company',
    category: 'inbound_credibility',
    officialUrl: 'https://www.linkedin.com/help/linkedin',
    verifiedAt: '2026-12-17',
    eligibility: 'A confirmed company page.',
    accountTypes: ['company_page'],
    integration: 'manual',
    restrictions: 'Company-page work is credibility, not a personal outreach lane.',
    internal: false,
    description: 'Company page content and credibility.',
    activities: [
      { key: 'content_published', label: 'Content published', unit: 'post', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 15 },
      { key: 'page_optimized', label: 'Page optimizations', unit: 'optimization', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 20 },
    ],
  },
  {
    slug: 'github',
    template: 'github',
    name: 'GitHub',
    category: 'inbound_credibility',
    officialUrl: 'https://docs.github.com/en/rest',
    verifiedAt: '2026-12-17',
    eligibility: 'A confirmed repository or profile.',
    accountTypes: ['developer', 'organization'],
    integration: 'connected_provider',
    restrictions: 'GitHub access uses an encrypted OAuth token with the minimum scope. Manual evidence remains available.',
    internal: false,
    description: 'Repository and profile credibility.',
    activities: [
      { key: 'repository_reviewed', label: 'Repositories reviewed', unit: 'repository', targetable: true, countingMode: 'distinct_prospect', evidencePolicy: 'internal_record', effortMinutes: 5 },
      { key: 'profile_optimized', label: 'Profiles optimized', unit: 'profile', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 20 },
    ],
  },
  {
    slug: 'clutch',
    template: 'clutch',
    name: 'Clutch',
    category: 'inbound_credibility',
    officialUrl: 'https://clutch.co/',
    verifiedAt: '2026-12-17',
    eligibility: 'A confirmed company profile.',
    accountTypes: ['company'],
    integration: 'manual',
    restrictions: 'Reviews must be genuine; Relay never fabricates a review or rating.',
    internal: false,
    description: 'Company credibility and verified reviews.',
    activities: [
      { key: 'profile_reviewed', label: 'Profiles reviewed', unit: 'profile', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 10 },
      { key: 'review_requested', label: 'Reviews requested', unit: 'request', targetable: true, countingMode: 'unique_verified_event', evidencePolicy: 'human_confirmation', effortMinutes: 5 },
    ],
  },
  {
    slug: 'personal-website',
    template: 'personal_website',
    name: 'Personal Website',
    category: 'inbound_credibility',
    officialUrl: 'https://relay.bpulse.dev/trust',
    verifiedAt: '2026-12-17',
    eligibility: 'A confirmed personal site.',
    accountTypes: ['internal'],
    integration: 'manual',
    restrictions: 'Recorded evidence only; Relay does not publish to the site.',
    internal: true,
    description: 'Personal site content and credibility.',
    activities: [
      { key: 'page_optimized', label: 'Pages optimized', unit: 'page', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 20 },
      { key: 'content_published', label: 'Content published', unit: 'post', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 15 },
    ],
  },
  {
    slug: 'company-website',
    template: 'company_website',
    name: 'Company Website',
    category: 'inbound_credibility',
    officialUrl: 'https://relay.bpulse.dev/trust',
    verifiedAt: '2026-12-17',
    eligibility: 'A confirmed company site.',
    accountTypes: ['internal'],
    integration: 'manual',
    restrictions: 'Recorded evidence only; Relay does not publish to the site.',
    internal: true,
    description: 'Company site content and credibility.',
    activities: [
      { key: 'page_optimized', label: 'Pages optimized', unit: 'page', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 20 },
      { key: 'content_published', label: 'Content published', unit: 'post', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 15 },
    ],
  },
  {
    slug: 'newsletter',
    template: 'newsletter',
    name: 'Newsletter',
    category: 'inbound_credibility',
    officialUrl: 'https://relay.bpulse.dev/trust',
    verifiedAt: '2026-12-17',
    eligibility: 'A confirmed publication list.',
    accountTypes: ['internal'],
    integration: 'manual',
    restrictions: 'Never fabricate subscribers or engagement.',
    internal: true,
    description: 'Newsletter production and distribution.',
    activities: [
      { key: 'issue_prepared', label: 'Issues prepared', unit: 'issue', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 30 },
      { key: 'issue_published', label: 'Issues published', unit: 'issue', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 10 },
    ],
  },
  {
    slug: 'seo-ai-search',
    template: 'seo_ai_search',
    name: 'SEO & AI Search',
    category: 'inbound_credibility',
    officialUrl: 'https://relay.bpulse.dev/trust',
    verifiedAt: '2026-12-17',
    eligibility: 'A confirmed owned property or profile.',
    accountTypes: ['internal'],
    integration: 'manual',
    restrictions: 'Ranking claims must be verifiable; Relay never fabricates rankings.',
    internal: true,
    description: 'Search and AI-visibility optimization.',
    activities: [
      { key: 'property_audited', label: 'Properties audited', unit: 'audit', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 20 },
      { key: 'optimization_applied', label: 'Optimizations applied', unit: 'optimization', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 20 },
    ],
  },
  {
    slug: 'communities',
    template: 'communities',
    name: 'Communities',
    category: 'inbound_credibility',
    officialUrl: 'https://relay.bpulse.dev/trust',
    verifiedAt: '2026-12-17',
    eligibility: 'A confirmed community membership.',
    accountTypes: ['internal'],
    integration: 'manual',
    restrictions: 'Participation must be genuine; Relay never fabricates community activity.',
    internal: true,
    description: 'Community participation and credibility.',
    activities: [
      { key: 'contribution_made', label: 'Contributions made', unit: 'contribution', targetable: true, countingMode: 'unique_verified_event', evidencePolicy: 'human_confirmation', effortMinutes: 10 },
      { ...ACQUISITION_ACTIVITIES.reply, key: 'community_reply_handled', label: 'Community replies handled', unit: 'reply' },
    ],
  },
  {
    slug: 'research',
    template: 'research',
    name: 'Research',
    category: 'internal_operations',
    officialUrl: 'https://relay.bpulse.dev/trust',
    verifiedAt: '2026-12-17',
    eligibility: 'An assigned researcher.',
    accountTypes: ['internal'],
    integration: 'manual',
    restrictions: 'Internal operations never impersonate a provider execution event.',
    internal: true,
    description: 'Internal research work.',
    activities: [
      { ...ACQUISITION_ACTIVITIES.research, key: 'research_completed', label: 'Research completed', unit: 'study' },
      { ...ACQUISITION_ACTIVITIES.followup, key: 'research_followup', label: 'Research follow-ups', unit: 'follow-up' },
    ],
  },
  {
    slug: 'profile-optimization',
    template: 'profile_optimization',
    name: 'Profile Optimization',
    category: 'internal_operations',
    officialUrl: 'https://relay.bpulse.dev/trust',
    verifiedAt: '2026-12-17',
    eligibility: 'An assigned professional identity and verified dossier evidence.',
    accountTypes: ['internal'],
    integration: 'manual',
    restrictions: 'Preparation is distinct from an externally applied change. Never fabricate experience or performance claims.',
    internal: true,
    description: 'Platform-specific profile optimization as assignable work.',
    activities: [
      { key: 'recommendation_prepared', label: 'Recommendations prepared', unit: 'recommendation', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 20 },
      { key: 'change_approved', label: 'Changes approved', unit: 'change', targetable: true, countingMode: 'completed_task', evidencePolicy: 'reviewer_approval', effortMinutes: 10 },
      { key: 'change_applied', label: 'Changes applied', unit: 'change', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 15 },
    ],
  },
  {
    slug: 'portfolio-development',
    template: 'portfolio_development',
    name: 'Portfolio Development',
    category: 'internal_operations',
    officialUrl: 'https://relay.bpulse.dev/trust',
    verifiedAt: '2026-12-17',
    eligibility: 'An assigned professional identity.',
    accountTypes: ['internal'],
    integration: 'manual',
    restrictions: 'Portfolio claims must be backed by verified dossier evidence.',
    internal: true,
    description: 'Portfolio and case-study development.',
    activities: [
      { key: 'project_drafted', label: 'Projects drafted', unit: 'project', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 30 },
      { key: 'project_published', label: 'Projects published', unit: 'project', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 15 },
    ],
  },
  {
    slug: 'proposal-preparation',
    template: 'proposal_preparation',
    name: 'Proposal Preparation',
    category: 'internal_operations',
    officialUrl: 'https://relay.bpulse.dev/trust',
    verifiedAt: '2026-12-17',
    eligibility: 'An assigned opportunity.',
    accountTypes: ['internal'],
    integration: 'manual',
    restrictions: 'Preparation is never a submitted application.',
    internal: true,
    description: 'Proposal and application material preparation.',
    activities: [
      { key: 'proposal_prepared', label: 'Proposals prepared', unit: 'proposal', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 30 },
      { key: 'material_reviewed', label: 'Materials reviewed', unit: 'review', targetable: true, countingMode: 'completed_task', evidencePolicy: 'reviewer_approval', effortMinutes: 15 },
    ],
  },
  {
    slug: 'client-retention',
    template: 'client_retention',
    name: 'Client Retention',
    category: 'internal_operations',
    officialUrl: 'https://relay.bpulse.dev/trust',
    verifiedAt: '2026-12-17',
    eligibility: 'An assigned client relationship.',
    accountTypes: ['internal'],
    integration: 'manual',
    restrictions: 'Recorded evidence only; Relay does not contact clients automatically.',
    internal: true,
    description: 'Client retention and check-in work.',
    activities: [
      { key: 'checkin_completed', label: 'Check-ins completed', unit: 'check-in', targetable: true, countingMode: 'unique_verified_event', evidencePolicy: 'human_confirmation', effortMinutes: 10 },
      { ...ACQUISITION_ACTIVITIES.reply, key: 'client_reply_handled', label: 'Client replies handled', unit: 'reply' },
    ],
  },
  {
    slug: 'renewals',
    template: 'renewals',
    name: 'Renewals',
    category: 'internal_operations',
    officialUrl: 'https://relay.bpulse.dev/trust',
    verifiedAt: '2026-12-17',
    eligibility: 'An assigned renewal opportunity.',
    accountTypes: ['internal'],
    integration: 'manual',
    restrictions: 'Renewal claims must reference a real commercial commitment.',
    internal: true,
    description: 'Renewal preparation and confirmed outcomes.',
    activities: [
      { key: 'renewal_prepared', label: 'Renewals prepared', unit: 'renewal', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 20 },
      { key: 'renewal_confirmed', label: 'Renewals confirmed', unit: 'renewal', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 10 },
    ],
  },
  {
    slug: 'content',
    template: 'content',
    name: 'Content',
    category: 'internal_operations',
    officialUrl: 'https://relay.bpulse.dev/trust',
    verifiedAt: '2026-12-17',
    eligibility: 'An assigned content owner.',
    accountTypes: ['internal'],
    integration: 'manual',
    restrictions: 'Content claims must be accurate and owned.',
    internal: true,
    description: 'Content production and publishing.',
    activities: [
      { key: 'content_drafted', label: 'Content drafted', unit: 'piece', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 30 },
      { key: 'content_published', label: 'Content published', unit: 'piece', targetable: true, countingMode: 'approved_manual_external', evidencePolicy: 'human_confirmation', effortMinutes: 10 },
    ],
  },
  {
    slug: 'training',
    template: 'training',
    name: 'Training',
    category: 'internal_operations',
    officialUrl: 'https://relay.bpulse.dev/trust',
    verifiedAt: '2026-12-17',
    eligibility: 'An assigned learner.',
    accountTypes: ['internal'],
    integration: 'manual',
    restrictions: 'Completion must be confirmed; Relay never fabricate certification.',
    internal: true,
    description: 'Training and enablement.',
    activities: [
      { key: 'module_completed', label: 'Modules completed', unit: 'module', targetable: true, countingMode: 'completed_task', evidencePolicy: 'internal_record', effortMinutes: 20 },
      { key: 'assessment_passed', label: 'Assessments passed', unit: 'assessment', targetable: true, countingMode: 'unique_verified_event', evidencePolicy: 'human_confirmation', effortMinutes: 15 },
    ],
  },
]

const BY_SLUG = new Map(CHANNEL_CAPABILITIES.map((capability) => [capability.slug, capability]))
const BY_TEMPLATE = new Map(CHANNEL_CAPABILITIES.map((capability) => [capability.template, capability]))

export function channelCapability(slugOrTemplate: string | null | undefined): ChannelCapability | null {
  if (!slugOrTemplate) return null
  const key = slugOrTemplate.trim().toLowerCase()
  return BY_SLUG.get(key) ?? BY_TEMPLATE.get(key) ?? null
}

/**
 * The channel templates an organization is allowed to configure. Kept as a
 * literal tuple so `ChannelTemplate` stays a closed union and the database
 * CHECK can be generated from the same list.
 */
export const CHANNEL_LIBRARY_TEMPLATES = [
  'linkedin',
  'upwork',
  'email',
  'direct_apply',
  'easy_apply',
  'contra',
  'fiverr',
  'freelancer',
  'peopleperhour',
  'guru',
  'toptal',
  'arc',
  'lemon_io',
  'malt',
  'referrals',
  'agency',
  'linkedin_company',
  'github',
  'clutch',
  'personal_website',
  'company_website',
  'newsletter',
  'seo_ai_search',
  'communities',
  'research',
  'profile_optimization',
  'portfolio_development',
  'proposal_preparation',
  'client_retention',
  'renewals',
  'content',
  'training',
] as const

/** True when the template is an internal operation rather than a platform. */
export function isInternalCapability(slugOrTemplate: string | null | undefined): boolean {
  return channelCapability(slugOrTemplate)?.internal ?? false
}
