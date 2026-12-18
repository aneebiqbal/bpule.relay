/**
 * The Breakthrough Pulse internal organization.
 *
 * Growth analytics describe the company's own marketing site, not a customer's
 * tenant. Migration 0020 seeds this exact id as the first organization, and
 * src/lib/auth/current.ts uses the same value for the demo organization, so the
 * growth tables stay readable by the internal admins and invisible to every
 * customer tenant.
 */
export const GROWTH_ORGANIZATION_ID = "11111111-1111-1111-1111-111111111111";
