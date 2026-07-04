import type { LiveBillingStatus } from "@/lib/stripe/types";

// Manual rollup values ("ACTIVE" | "PAID" | "PENDING" | "CANCELED") plus the
// live Stripe statuses — every value is a key BillingPill already styles.
export type CoarseBillingStatus =
  | LiveBillingStatus
  | "ACTIVE"
  | "PAID"
  | "PENDING";

/** Best coarse status for a client: live Stripe status wins, else the manual
 *  service-plan rollup, else null. Safe for all roles (no money in it). */
export function coarseBillingStatus(
  liveStatus: LiveBillingStatus | null,
  manualRollup: "ACTIVE" | "PAID" | "PENDING" | "CANCELED" | null
): CoarseBillingStatus | null {
  return liveStatus ?? manualRollup ?? null;
}

const PAYING = new Set<CoarseBillingStatus>(["PAYING", "ACTIVE", "PAID"]);

export function isPayingCoarse(status: CoarseBillingStatus | null): boolean {
  return status != null && PAYING.has(status);
}
