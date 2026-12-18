/**
 * Canonical growth event taxonomy.
 *
 * These are the events the Growth Dashboard counts. Product telemetry keeps its
 * own names (src/lib/analytics/events.ts, src/lib/analytics/tracker.ts); the
 * ingestion layer maps them here so the dashboard has one vocabulary.
 *
 * Nothing in this file accepts free-text content. Every property is a short
 * enum, a count, or an id — never a message body, draft, email or token.
 */
export const GrowthEvents = {
  // Acquisition
  LANDING_VIEWED: "landing_viewed",
  PRICING_VIEWED: "pricing_viewed",
  START_FREE_CLICKED: "start_free_clicked",

  // Conversion
  SIGNUP_STARTED: "signup_started",
  SIGNUP_COMPLETED: "signup_completed",
  LOGIN_COMPLETED: "login_completed",

  // Activation
  ACTIVATION_STARTED: "activation_started",
  ACTIVATION_COMPLETED: "activation_completed",
  FIRST_LEAD_SAVED: "first_lead_saved",
  FIRST_OUTREACH_GENERATED: "first_outreach_generated",

  // Retention / product usage
  SESSION_RETURNED: "session_returned",
  HOME_OPENED: "home_opened",
  PROSPECT_ANALYSIS_COMPLETED: "prospect_analysis_completed",
  LEAD_SAVED: "lead_saved",
  OUTREACH_GENERATED: "outreach_generated",
  CONTENT_PUBLISHED: "content_published",

  // Revenue
  SUBSCRIPTION_STARTED: "subscription_started",
  SUBSCRIPTION_RENEWED: "subscription_renewed",
  SUBSCRIPTION_CANCELLED: "subscription_cancelled",

  // Navigation
  PAGE_VIEW: "page_view",
} as const;

export type GrowthEventName =
  (typeof GrowthEvents)[keyof typeof GrowthEvents];

/** Events that count as a conversion in the funnel. */
export const CONVERSION_EVENTS: readonly GrowthEventName[] = [
  GrowthEvents.SIGNUP_COMPLETED,
];

/** Events that count as an activated user. */
export const ACTIVATION_EVENTS: readonly GrowthEventName[] = [
  GrowthEvents.ACTIVATION_COMPLETED,
  GrowthEvents.FIRST_LEAD_SAVED,
  GrowthEvents.FIRST_OUTREACH_GENERATED,
];

/** Events that count as revenue. */
export const REVENUE_EVENTS: readonly GrowthEventName[] = [
  GrowthEvents.SUBSCRIPTION_STARTED,
  GrowthEvents.SUBSCRIPTION_RENEWED,
];

/**
 * Map a product telemetry event name to a growth event name. Unknown names are
 * returned unchanged so new telemetry is visible rather than dropped.
 */
const PRODUCT_EVENT_MAP: Record<string, GrowthEventName> = {
  signup_started: GrowthEvents.SIGNUP_STARTED,
  signup_completed: GrowthEvents.SIGNUP_COMPLETED,
  login_completed: GrowthEvents.LOGIN_COMPLETED,
  activation_started: GrowthEvents.ACTIVATION_STARTED,
  activation_completed: GrowthEvents.ACTIVATION_COMPLETED,
  lead_saved: GrowthEvents.LEAD_SAVED,
  outreach_generated: GrowthEvents.OUTREACH_GENERATED,
  home_opened: GrowthEvents.HOME_OPENED,
  prospect_analysis_completed: GrowthEvents.PROSPECT_ANALYSIS_COMPLETED,
  studio_draft_posted: GrowthEvents.CONTENT_PUBLISHED,
  page_view: GrowthEvents.PAGE_VIEW,
};

export function toGrowthEventName(raw: string): GrowthEventName {
  return PRODUCT_EVENT_MAP[raw] ?? (raw as GrowthEventName);
}

/** Whether an event is meaningful for the growth dashboard at all. */
export function isGrowthEvent(raw: string): boolean {
  return Object.values(GrowthEvents).includes(raw as GrowthEventName);
}
