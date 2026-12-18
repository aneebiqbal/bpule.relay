/**
 * Canonical indexable page registry.
 *
 * One authority for "what Google may index". The sitemap, the robots rules and
 * the SEO metadata manager all read this list, so a page cannot drift between
 * them. Add a public page here, not in three places.
 *
 * Keep this list to genuinely public, indexable surfaces. Auth screens, the
 * authenticated app, fixtures and APIs never belong here.
 */
import type { MetadataRoute } from "next";

type ChangeFrequency = NonNullable<MetadataRoute.Sitemap[number]["changeFrequency"]>;

export interface PublicPage {
  path: string;
  /** Short human label for the SEO manager. */
  label: string;
  /** Group used to order the SEO manager. */
  group: "Core" | "Docs" | "Legal";
  title: string;
  description: string;
  changeFrequency: ChangeFrequency;
  priority: number;
}

const docs = (path: string, label: string, description: string): PublicPage => ({
  path: `/docs/${path}`,
  label,
  group: "Docs",
  title: `${label} | Relay`,
  description,
  changeFrequency: "monthly",
  priority: 0.6,
});

export const PUBLIC_PAGES: PublicPage[] = [
  {
    path: "/",
    label: "Home",
    group: "Core",
    title: "Relay — The operating system for business growth",
    description:
      "Relay connects your profiles, people, channels and opportunities in one system for business development teams, agencies and founders. AI prepares. People make the move.",
    changeFrequency: "weekly",
    priority: 1,
  },
  {
    path: "/pricing",
    label: "Pricing",
    group: "Core",
    title: "Pricing | Relay",
    description:
      "Simple, honest pricing. Start free with prospect checks, daily sends and Studio generations. Upgrade when you're ready.",
    changeFrequency: "monthly",
    priority: 0.8,
  },
  {
    path: "/docs",
    label: "Documentation",
    group: "Docs",
    title: "Documentation | Relay",
    description:
      "Learn how Relay works — setup, daily BD workflows, outreach, Studio, oversight and analytics.",
    changeFrequency: "weekly",
    priority: 0.7,
  },
  docs(
    "getting-started",
    "Getting Started",
    "Set up Relay, connect your first profile and reach first value in one sitting.",
  ),
  docs(
    "founder-setup",
    "Founder & Admin Setup",
    "Organization setup, revenue identities, seats, roles and the admin controls founders own.",
  ),
  docs(
    "identities",
    "Revenue Identities",
    "What revenue identities are and how Relay routes work to the right person.",
  ),
  docs(
    "team",
    "Inviting & Assigning BDs",
    "Invite the team, assign revenue identities and keep one canonical owner per profile.",
  ),
  docs(
    "bd-workflow",
    "BD Daily Workflow",
    "The daily loop: review the queue, work a lead, send, log the outcome.",
  ),
  docs(
    "prospect-check",
    "Prospect Check",
    "Research a prospect against a published rubric and decide send, research more or skip.",
  ),
  docs(
    "leads",
    "Leads",
    "Leads, pipeline stages, scores and the evidence behind every qualification.",
  ),
  docs(
    "outreach",
    "Outreach",
    "Voice-calibrated drafts, claim grounding and the human review step before anything sends.",
  ),
  docs(
    "follow-ups",
    "Follow-ups & Replies",
    "Follow-up cadence, reply handling and outcome logging that keeps the pipeline honest.",
  ),
  docs(
    "jobs",
    "Jobs & Proposals",
    "Job discovery, fit matching and proposal preparation for freelance and agency work.",
  ),
  docs(
    "studio",
    "Studio",
    "Turn your expertise into content: ideas, drafts, visuals and the growth queue.",
  ),
  docs(
    "oversight",
    "Team Oversight",
    "How managers read pipeline, activity and outcome truth across the team.",
  ),
  docs(
    "analytics",
    "Analytics",
    "What Relay measures: pipeline metrics, AI pipeline metrics and analytics privacy.",
  ),
  docs(
    "usage",
    "Usage & Limits",
    "Free and paid limits, quota behavior and what happens when a limit is reached.",
  ),
  docs(
    "account",
    "Account & Security",
    "Accounts, sessions, data export, deletion and security controls.",
  ),
  docs(
    "faq",
    "FAQ",
    "Answers to the questions founders and teams ask before and after signing up.",
  ),
  {
    path: "/privacy",
    label: "Privacy Policy",
    group: "Legal",
    title: "Privacy Policy | Relay",
    description:
      "What Relay collects, why, who it is shared with, and the controls you have over it.",
    changeFrequency: "yearly",
    priority: 0.3,
  },
  {
    path: "/terms",
    label: "Terms of Service",
    group: "Legal",
    title: "Terms of Service | Relay",
    description: "The terms that govern use of Relay.",
    changeFrequency: "yearly",
    priority: 0.3,
  },
  {
    path: "/security",
    label: "Security",
    group: "Legal",
    title: "Security | Relay",
    description:
      "How Relay protects your data: tenant isolation, access controls, encryption and audits.",
    changeFrequency: "yearly",
    priority: 0.3,
  },
  {
    path: "/trust",
    label: "Trust Center",
    group: "Legal",
    title: "Trust Center | Relay",
    description:
      "How Relay protects your data: tenant isolation, access controls, encryption, AI data flows and subprocessors.",
    changeFrequency: "yearly",
    priority: 0.3,
  },
  {
    path: "/acceptable-use",
    label: "Acceptable Use",
    group: "Legal",
    title: "Acceptable Use | Relay",
    description: "The acceptable-use rules for Relay.",
    changeFrequency: "yearly",
    priority: 0.2,
  },
  {
    path: "/ai-policy",
    label: "AI Policy",
    group: "Legal",
    title: "AI Policy | Relay",
    description:
      "How Relay uses AI: what data is sent to providers, how models are selected, and honest capability claims.",
    changeFrequency: "yearly",
    priority: 0.3,
  },
];

/** Paths that are public but must never be indexed (auth screens). */
export const NOINDEX_PUBLIC_PATHS = [
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
] as const;

export function isPublicPage(path: string): boolean {
  return PUBLIC_PAGES.some((page) => page.path === path);
}

/**
 * A stored `robots_index = false` override removes a page from the sitemap.
 * Without this, the SEO manager's "noindex" toggle and the sitemap disagree.
 */
export function isIndexablePage(
  page: PublicPage,
  overrides?: { robotsIndex?: boolean },
): boolean {
  return overrides?.robotsIndex !== false;
}
