// How the Team tab labels a person. The lib status stays ACTIVE / INVITED / REMOVED; a person whose
// invite lapsed without ever joining reads "Invite expired" rather than "Removed".
import type { AgencyUserRow } from "@/lib/agencies/invites";

export type TeamStatusView = { label: "Active" | "Invited" | "Removed" | "Invite expired"; tone: "ok" | "pending" | "muted" };

export function teamStatusView(row: Pick<AgencyUserRow, "status" | "everJoined">): TeamStatusView {
  if (row.status === "ACTIVE") return { label: "Active", tone: "ok" };
  if (row.status === "INVITED") return { label: "Invited", tone: "pending" };
  return row.everJoined ? { label: "Removed", tone: "muted" } : { label: "Invite expired", tone: "muted" };
}
