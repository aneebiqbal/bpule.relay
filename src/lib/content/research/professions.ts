import type { EvidenceQuality } from '@/lib/domain/types'

/**
 * A source-specific outlet a profession reads. `feedUrl` is a real RSS/Atom
 * feed; `trendSourceKey` reuses an existing `src/lib/trends` adapter. There are
 * deliberately no generic "search the web" entries.
 */
export interface ProfessionSource {
  outlet: string
  query: string
  feedUrl?: string
  trendSourceKey?: string
  evidenceQuality: EvidenceQuality
}

export interface ProfessionProfile {
  profession: string
  sources: ProfessionSource[]
}

const feed = (outlet: string, query: string, feedUrl: string, evidenceQuality: EvidenceQuality = 'medium'): ProfessionSource =>
  ({ outlet, query, feedUrl, evidenceQuality })
const trend = (outlet: string, query: string, trendSourceKey: string, evidenceQuality: EvidenceQuality = 'medium'): ProfessionSource =>
  ({ outlet, query, trendSourceKey, evidenceQuality })

export const PROFESSIONS: Record<string, ProfessionProfile> = {
  'software-engineer': {
    profession: 'software-engineer',
    sources: [
      trend('Hacker News', 'software engineering', 'hackernews-top'),
      trend('GitHub Trending', 'trending open source', 'github-trending', 'high'),
      trend('dev.to', 'software engineering', 'devto-popular'),
      trend('Lobsters', 'software engineering', 'lobsters-hot'),
      feed('Ars Technica', 'software engineering', 'https://feeds.arstechnica.com/arstechnica/index', 'high'),
      feed('The Register', 'software engineering', 'https://www.theregister.com/headlines.atom'),
    ],
  },
  founder: {
    profession: 'founder',
    sources: [
      feed('Y Combinator', 'startup lessons', 'https://www.ycombinator.com/blog/rss.xml', 'high'),
      feed('First Round Review', 'startup operations', 'https://review.firstround.com/feed', 'high'),
      feed('a16z', 'startup market shifts', 'https://a16z.com/feed/', 'high'),
      feed('TechCrunch Startups', 'startup funding', 'https://techcrunch.com/category/startups/feed/', 'high'),
      feed('Entrepreneur', 'founder strategy', 'https://www.entrepreneur.com/feed'),
    ],
  },
  hr: {
    profession: 'hr',
    sources: [
      feed('SHRM', 'workplace policy', 'https://www.shrm.org/topics-tools/news.rss', 'high'),
      feed('TLNT', 'talent acquisition', 'https://www.tlnt.com/feed/', 'high'),
      feed('HR Executive', 'hr leadership', 'https://hrexecutive.com/feed/', 'high'),
      feed('LinkedIn Talent Blog', 'talent strategy', 'https://www.linkedin.com/business/talent/blog/rss'),
      feed('HR Dive', 'workplace news', 'https://www.hrdive.com/feeds/news/', 'high'),
    ],
  },
  recruiting: {
    profession: 'recruiting',
    sources: [
      feed('LinkedIn Talent Blog', 'sourcing strategy', 'https://www.linkedin.com/business/talent/blog/rss'),
      feed('SHRM', 'hiring metrics', 'https://www.shrm.org/topics-tools/news.rss', 'high'),
      feed('Recruiter.com', 'recruiting practice', 'https://www.recruiter.com/feed/'),
      feed('HR Executive', 'talent acquisition', 'https://hrexecutive.com/feed/', 'high'),
      feed('The Talent Board', 'candidate experience', 'https://www.thetalentboard.org/feed/'),
    ],
  },
  marketing: {
    profession: 'marketing',
    sources: [
      feed('HubSpot Marketing', 'inbound marketing', 'https://blog.hubspot.com/marketing/feed', 'high'),
      feed('MarketingWeek', 'marketing strategy', 'https://www.marketingweek.com/feed/', 'high'),
      feed('AdWeek', 'advertising', 'https://www.adweek.com/feed/', 'high'),
      feed('CXL', 'conversion optimization', 'https://cxl.com/feed/', 'high'),
      feed('Social Media Examiner', 'social media marketing', 'https://www.socialmediaexaminer.com/feed/'),
    ],
  },
  product: {
    profession: 'product',
    sources: [
      feed('Mind the Product', 'product management', 'https://www.mindtheproduct.com/feed/', 'high'),
      feed('Product Hunt', 'new product launches', 'https://www.producthunt.com/feed', 'high'),
      feed("Lenny's Newsletter", 'product growth', 'https://www.lennysnewsletter.com/feed', 'high'),
      feed('SVPG', 'product strategy', 'https://svpg.com/feed/', 'high'),
      feed('Product School', 'product careers', 'https://www.productschool.com/blog/feed/'),
    ],
  },
  design: {
    profession: 'design',
    sources: [
      feed('Smashing Magazine', 'web design', 'https://www.smashingmagazine.com/feed/', 'high'),
      feed('Nielsen Norman Group', 'ux research', 'https://www.nngroup.com/feed/rss/', 'high'),
      feed('A List Apart', 'design practice', 'https://alistapart.com/main/feed/', 'high'),
      feed('UX Collective', 'product design', 'https://uxdesign.cc/feed'),
    ],
  },
  writer: {
    profession: 'writer',
    sources: [
      feed('ProBlogger', 'writing practice', 'https://problogger.com/feed/'),
      feed('Copyblogger', 'copywriting', 'https://copyblogger.com/feed/', 'high'),
      feed('Jane Friedman', 'publishing industry', 'https://janefriedman.com/feed/', 'high'),
      feed('Content Marketing Institute', 'content strategy', 'https://contentmarketinginstitute.com/feed/', 'high'),
    ],
  },
}

export function getProfession(profession: string): ProfessionProfile | null {
  return PROFESSIONS[profession] ?? null
}

export function listProfessions(): string[] {
  return Object.keys(PROFESSIONS)
}
