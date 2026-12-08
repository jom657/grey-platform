// Pure selection logic behind the Add clients screen (spec §5.3): which rows start ticked, the
// per-service picks, the footer count, the MatchRow -> Selection mapping and the Add one client
// lookup. No I/O, so it is tested without a DOM (src/components/agency-workspace/__tests__).
import type { ServiceKey } from "./board";
import type { CreateAndLinkResult, Selection } from "./create-and-link";
import type { FoundProperty } from "./lister";
import { normalizeDomain, type MatchRow } from "./match";
import { parseReportDay } from "@/lib/clients/report-day";
import { TEAM_READ_ONLY } from "@/lib/portal/read-only";

export const SERVICE_ORDER: ServiceKey[] = ["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA", "GOOGLE_ADS"];
export const SERVICE_LABEL: Record<ServiceKey, string> = {
  GOOGLE_GBP: "Business Profile",
  GOOGLE_GSC: "Search Console",
  GOOGLE_GA: "GA4",
  GOOGLE_ADS: "Ads",
};
export const NEW_CLIENT = "__new"; // candidate choice: create a new client instead of linking
export const READ_ONLY = TEAM_READ_ONLY;

export type Bucket = "matched" | "already" | "new" | "notsure";

// Tab rules (kept in one place):
//  new      confidence "new": no client matched.
//  notsure  name_only (a name is a guess), or several candidate clients and none chosen.
//  already  a matched client and nothing left to link (every service is linked, blocked or absent).
//  matched  website_and_name / website with exactly one client and something new to link.
export function bucketOf(row: MatchRow): Bucket {
  if (row.confidence === "new") return "new";
  if (row.confidence === "name_only" || (!row.client && row.candidates.length > 1)) return "notsure";
  if (row.client && !hasPickable(row)) return "already";
  return "matched";
}

/** A service with something to choose: present, not blocked, not already on the matched client. */
export function pickable(row: MatchRow, s: ServiceKey): boolean {
  return !!row.properties[s]?.length && !row.blocked[s] && !row.alreadyLinked[s]?.length;
}

export type AddState = {
  ticked: Record<string, boolean>;
  picks: Record<string, Partial<Record<ServiceKey, string>>>; // externalId chosen; absent = first
  candidate: Record<string, string>; // row key -> client id, NEW_CLIENT or absent
};

export function initialState(rows: MatchRow[]): AddState {
  const ticked: AddState["ticked"] = {};
  for (const r of rows) ticked[r.key] = r.ticked && hasPickable(r) && bucketOf(r) !== "already";
  return { ticked, picks: {}, candidate: {} };
}

const hasPickable = (r: MatchRow): boolean => SERVICE_ORDER.some((s) => pickable(r, s));

/** Whether the row's checkbox may be ticked right now. */
export function canTick(row: MatchRow, state: AddState): boolean {
  if (bucketOf(row) === "already") return false;
  if (bucketOf(row) === "notsure") return !!state.candidate[row.key];
  return hasPickable(row);
}

export const tick = (s: AddState, key: string, on: boolean): AddState => ({ ...s, ticked: { ...s.ticked, [key]: on } });
export const pickProperty = (s: AddState, key: string, service: ServiceKey, externalId: string): AddState => ({
  ...s,
  picks: { ...s.picks, [key]: { ...s.picks[key], [service]: externalId } },
});
export const chooseCandidate = (s: AddState, key: string, value: string): AddState => ({
  ...s,
  candidate: { ...s.candidate, [key]: value },
  ticked: { ...s.ticked, [key]: value !== "" },
});

function domainOfRow(row: MatchRow): string | null {
  return row.key.startsWith("name:") || row.key.startsWith("id:") ? null : row.key;
}

function chosenPicks(row: MatchRow, chosen: AddState["picks"][string] = {}): Selection["picks"] {
  const picks: Selection["picks"] = [];
  for (const s of SERVICE_ORDER) {
    if (!pickable(row, s)) continue;
    const list = row.properties[s]!;
    const p: FoundProperty = list.find((x) => x.externalId === chosen[s]) ?? list[0];
    picks.push({ service: s, externalId: p.externalId, via: p.via });
  }
  return picks;
}

function selectionFor(row: MatchRow, state: AddState): Selection | null {
  if (!state.ticked[row.key] || bucketOf(row) === "already") return null;
  const picks = chosenPicks(row, state.picks[row.key]);
  const bucket = bucketOf(row);
  let clientId: string | null;
  if (bucket === "notsure") {
    const c = state.candidate[row.key];
    if (!c) return null;
    clientId = c === NEW_CLIENT ? null : c;
  } else clientId = row.client?.id ?? null;
  if (clientId) return { clientAccountId: clientId, picks };
  return { clientAccountId: null, newClient: { businessName: row.businessName, website: domainOfRow(row), reportDay: null }, picks };
}

export function buildSelections(rows: MatchRow[], state: AddState): Selection[] {
  return rows.map((r) => selectionFor(r, state)).filter((x): x is Selection => x !== null);
}

export function footerCounts(rows: MatchRow[], state: AddState): { selected: number; linked: number; created: number } {
  const sel = buildSelections(rows, state);
  const created = sel.filter((s) => !s.clientAccountId).length;
  return { selected: sel.length, linked: sel.length - created, created };
}

export type SubmitOutcome = { ok: true; message: string; skipped: string[] } | { ok: false; message: string };

/** Runs the action and words the result; errors are never shown raw. */
export async function submitSelections(
  agencyId: string,
  rows: MatchRow[],
  state: AddState,
  create: (agencyId: string, selections: Selection[]) => Promise<CreateAndLinkResult>,
): Promise<SubmitOutcome> {
  return runCreate(agencyId, buildSelections(rows, state), create);
}

export async function runCreate(
  agencyId: string,
  selections: Selection[],
  create: (agencyId: string, selections: Selection[]) => Promise<CreateAndLinkResult>,
): Promise<SubmitOutcome> {
  try {
    const r = await create(agencyId, selections);
    return { ok: true, message: `Linked ${r.linked}, created ${r.created}`, skipped: r.skipped.map((s) => `${s.businessName}: ${s.reason}`) };
  } catch (e) {
    const m = e instanceof Error ? e.message : "";
    if (m === READ_ONLY) return { ok: false, message: READ_ONLY };
    if (m === "Forbidden") return { ok: false, message: "You don't have access to add clients here." };
    return { ok: false, message: "Couldn't create and link these clients. Try again." };
  }
}

export type AddOneInput = { name: string; website: string; reportDay: string };
export type AddOneResult = { ok: true; row: MatchRow | null; selection: Selection } | { ok: false; error: string };

/** Add one client: the matcher row for the typed domain (if any) decides the picks; none = create with no picks. */
export function buildAddOneSelection(rows: MatchRow[], input: AddOneInput): AddOneResult {
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Enter the business name." };
  let reportDay: number | null;
  try {
    reportDay = parseReportDay(input.reportDay);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Reporting day must be a whole number from 1 to 31" };
  }
  const domain = normalizeDomain(input.website);
  const row = domain ? (rows.find((r) => r.key === domain) ?? null) : null;
  if (!row || bucketOf(row) === "already") {
    const existing = row?.client;
    if (existing) return { ok: true, row, selection: { clientAccountId: existing.id, picks: [] } };
    return { ok: true, row: null, selection: { clientAccountId: null, newClient: { businessName: name, website: domain, reportDay }, picks: [] } };
  }
  const picks = chosenPicks(row);
  if (row.client) return { ok: true, row, selection: { clientAccountId: row.client.id, picks } };
  return { ok: true, row, selection: { clientAccountId: null, newClient: { businessName: name, website: domain, reportDay }, picks } };
}
