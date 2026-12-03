import type { Health } from "@/lib/platform-health/read";
import { NeedsAttention } from "./NeedsAttention";
import { AgenciesHealthTable } from "./AgenciesHealthTable";

/** The Health page's rows for one agency, shown at the top of its page. */
export function AgencyHealthSummary({ health }: { health: Health }) {
  const notSetUp = health.agencies.filter((a) => !a.setUp).length;
  return (
    <div className="space-y-6">
      <NeedsAttention groups={health.needsAttention} total={health.openCount} notSetUp={notSetUp} />
      <AgenciesHealthTable agencies={health.agencies} />
    </div>
  );
}
