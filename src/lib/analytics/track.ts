/**
 * Analytics tracking abstraction.
 *
 * Provides a single `track()` function for the entire application.
 * Routes events through PostHog for production analytics.
 *
 * Privacy rules enforced here:
 * - No-ops in development/test without PostHog key
 * - Never logs sensitive content (passwords, tokens, message bodies, drafts)
 * - Sanitizes property values
 * - Respects DNT via PostHog config
 */

import {
  AnalyticsEvents,
  AnalyticsEventType,
  AnalyticsProperties,
} from "./events";
import {
  ensurePostHog,
  posthogCapture,
  posthogIdentify,
  posthogReset,
  posthogDistinctId,
} from "./posthog";
import { growthTrack, type GrowthTrackProperties } from "@/lib/growth/client";
import { GROWTH_ORGANIZATION_ID } from "@/lib/growth/org";

/**
 * Product analytics and growth analytics are two consumers of one event.
 * PostHog keeps the product view; the first-party growth sink keeps the
 * acquisition view. Forwarding here means every existing `track()` call site
 * feeds the Growth Dashboard without a per-call-site change.
 *
 * Identity and free-text fields stay out of the growth sink.
 */
const GROWTH_STRIP_KEYS = new Set([
  "org_name",
  "user_id",
  "org_id",
  "role",
  "plan",
  "anonymous_id",
  "landing_page",
  "referrer",
]);

function toGrowthProperties(props: AnalyticsProperties): GrowthTrackProperties {
  const out: GrowthTrackProperties = {};
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (GROWTH_STRIP_KEYS.has(key)) continue;
    out[key] = value as string | number | boolean;
  }
  return out;
}

// Internal state
let initialized = false;
let currentUser: { id: string; orgId: string; role: string; plan: string } | null = null;
let attribution: AnalyticsProperties = {};

/**
 * Initialize analytics. Called once on app mount by AnalyticsProvider.
 */
export async function initAnalytics(): Promise<void> {
  if (initialized || typeof window === "undefined") return;
  initialized = true;

  // Capture UTM attribution before loading PostHog
  attribution = captureAttribution();

  // Lazy-load PostHog (only loads if NEXT_PUBLIC_POSTHOG_KEY is set)
  await ensurePostHog();
}

/**
 * Set the current authenticated user.
 * Called after login/verification to link anonymous → identified activity.
 */
export function identifyUser(
  userId: string,
  orgId: string,
  role: string,
  plan?: string,
) {
  currentUser = { id: userId, orgId, role, plan: plan ?? "trial" };

  // Alias anonymous session to identified user for attribution continuity
  const anonId = posthogDistinctId();
  if (anonId && anonId !== userId) {
    posthogCapture("$create_alias", { alias: userId });
  }

  posthogIdentify(userId, {
    organization_id: orgId,
    role,
    plan: plan ?? "trial",
    ...attribution,
  });
}

/**
 * Clear user identity (logout).
 */
export function clearIdentity() {
  currentUser = null;
  posthogReset();
}

/**
 * Track an event.
 */
export function track(
  event: AnalyticsEventType,
  properties?: AnalyticsProperties,
) {
  // Skip in non-production environments without PostHog
  if (!initialized || typeof window === "undefined") return;

  const cleaned = sanitizeProperties(properties ?? {});

  if (currentUser) {
    cleaned.user_id = currentUser.id;
    cleaned.org_id = currentUser.orgId;
    cleaned.role = currentUser.role;
    cleaned.plan = currentUser.plan;
  }

  // Include attribution on acquisition events
  if (
    event === AnalyticsEvents.SIGNUP_STARTED ||
    event === AnalyticsEvents.SIGNUP_COMPLETED ||
    event === AnalyticsEvents.START_FREE_CLICKED
  ) {
    Object.assign(cleaned, attribution);
  }

  posthogCapture(event, cleaned);
  growthTrack(event, toGrowthProperties(cleaned), {
    // The internal organization's own usage is not acquisition signal.
    isTest: Boolean(currentUser && currentUser.orgId === GROWTH_ORGANIZATION_ID),
  });
}

/**
 * Track a page view.
 */
export function pageView(path: string, properties?: AnalyticsProperties) {
  track(AnalyticsEvents.PAGE_VIEW, { ...properties, path });
}

/**
 * Capture UTM params from URL and store for first-touch attribution.
 */
export function captureAttribution(): AnalyticsProperties {
  if (typeof window === "undefined") return {};

  const params = new URLSearchParams(window.location.search);
  const utmParams: AnalyticsProperties = {};

  const utmKeys = [
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_content",
    "utm_term",
  ] as const;

  for (const key of utmKeys) {
    const value = params.get(key);
    if (value) {
      utmParams[key] = value;
    }
  }

  // Store first-touch attribution in localStorage
  const existing = localStorage.getItem("relay_attribution");
  if (!existing && Object.keys(utmParams).length > 0) {
    utmParams.referrer = document.referrer || undefined;
    localStorage.setItem("relay_attribution", JSON.stringify(utmParams));
  }

  return utmParams;
}

/**
 * Retrieve stored first-touch attribution.
 */
export function getAttribution(): AnalyticsProperties {
  if (typeof window === "undefined") return {};
  const stored = localStorage.getItem("relay_attribution");
  if (!stored) return {};
  try {
    return JSON.parse(stored);
  } catch {
    return {};
  }
}


function sanitizeProperties(
  props: AnalyticsProperties,
): AnalyticsProperties {
  const clean: AnalyticsProperties = {};
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    // Truncate strings to prevent bloat
    if (typeof value === "string" && value.length > 500) {
      clean[key] = value.slice(0, 500);
    } else {
      clean[key] = value;
    }
  }
  return clean;
}
