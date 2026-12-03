// Fix actions re-check their problem right away (spec §5.5, final review I3),
// so a fixed row is gone when the team goes back to Health and never reaches
// the next digest. Never throws: a failed re-check leaves the row for the next
// reconcile (at most 15 minutes later), and the fix itself has already worked.
import { reconcileSubjects, type FixSelector } from "./reconcile";

export type { FixSelector } from "./reconcile";

export async function reconcileAfterFix(selectors: FixSelector[]): Promise<void> {
  try {
    await reconcileSubjects(selectors);
  } catch (err) {
    console.error("[platform-health] re-check after fix failed:", err instanceof Error ? err.message : err);
  }
}

/** An agency login, reply-to or Gmail changed: its logins, client email and analytics skips. */
export const agencyFixSelectors = (agencyId: string): FixSelector[] => [
  { part: "logins", agencyId },
  { part: "senders", agencyId },
  { part: "analytics", agencyId },
];

/** A client's own login or data source ids changed: its logins and analytics rows. */
export const clientFixSelectors = (clientAccountId: string): FixSelector[] => [
  { part: "logins", clientAccountId },
  { part: "analytics", clientAccountId },
];

/** The grey account changed: it touches every agency. */
export const PLATFORM_FIX_SELECTORS: FixSelector[] = [{ part: "logins" }, { part: "senders" }, { part: "analytics" }];
