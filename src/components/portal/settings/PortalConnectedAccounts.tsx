// The agency's own read-only list of connected accounts (connecting and disconnecting come later).
// A service running on the platform's shared account reads "Managed by your account manager";
// the shared account's address is never shown.
import { AGENCY_SERVICES } from "@/lib/agencies/constants";

export const SERVICE_LABELS: Record<string, string> = {
  GOOGLE_GBP: "Google Business Profile",
  GOOGLE_ADS: "Google Ads",
  GOOGLE_GMAIL: "Gmail (client email)",
  GOOGLE_DRIVE: "Google Drive",
  WHATSAPP: "WhatsApp",
  CALLRAIL: "CallRail",
  LSA_PORTAL: "Local Services Ads",
  META: "Facebook and Instagram",
};

export type AccountRow = { service: string; state: "connected" | "needs-reconnect" | "managed" | "not-connected"; label: string | null };

/** One row per service: the agency's own connection, else managed by us, else not connected. */
export function accountRows(
  connections: { service: string; status: string; label: string | null }[],
  onPlatform: string[],
): AccountRow[] {
  return AGENCY_SERVICES.map((service) => {
    const own = connections.find((c) => c.service === service);
    if (own) {
      return { service, state: own.status === "CONNECTED" ? "connected" : "needs-reconnect", label: own.label };
    }
    if (onPlatform.includes(service)) return { service, state: "managed", label: null };
    return { service, state: "not-connected", label: null };
  });
}

const STATE_TEXT: Record<AccountRow["state"], string> = {
  connected: "Connected",
  "needs-reconnect": "Needs reconnecting",
  managed: "Managed by your account manager",
  "not-connected": "Not connected",
};

export function PortalConnectedAccounts({
  connections,
  onPlatform,
  focus,
}: {
  connections: { service: string; status: string; label: string | null }[];
  onPlatform: string[];
  focus?: string;
}) {
  const rows = accountRows(connections, onPlatform);
  return (
    <section className="rounded-xl border border-border bg-card">
      <div className="border-b border-border px-5 py-4">
        <h2 className="text-[13.5px] font-semibold tracking-tight">Connected accounts</h2>
        <p className="mt-1 text-xs text-muted-foreground">The accounts your clients&apos; work runs on. Your account manager connects them for now.</p>
      </div>
      <ul>
        {rows.map((r) => (
          <li
            key={r.service}
            id={`account-${r.service}`}
            className={`flex items-center justify-between gap-4 border-t border-border/50 px-5 py-3 first:border-0 ${
              focus === r.service ? "bg-primary/5" : ""
            }`}
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">{SERVICE_LABELS[r.service] ?? r.service}</p>
              {r.label && r.state !== "managed" && <p className="truncate text-xs text-muted-foreground">{r.label}</p>}
            </div>
            <span
              className={`shrink-0 text-xs font-medium ${
                r.state === "connected" ? "text-emerald-700 dark:text-emerald-300" : r.state === "needs-reconnect" ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"
              }`}
            >
              {STATE_TEXT[r.state]}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
