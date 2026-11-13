// CallRail API v3. Keys are tied to a CallRail user and can span several accounts.
import { parseCall, type CallrailCall } from "./parse";

const BASE = "https://api.callrail.com/v3";
const TIMEOUT_MS = 15_000;
const MAX_PAGES = 10;
// Added to CallRail's default call fields.
const CALL_FIELDS = "company_id,source,source_name";

export class CallrailApiError extends Error {
  constructor(
    public status: number,
    path: string,
  ) {
    super(`CallRail ${path} returned ${status}`);
    this.name = "CallrailApiError";
  }
}

export async function callrailFetch<T>(apiKey: string, path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { Authorization: `Token token="${apiKey}"` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new CallrailApiError(res.status, path.split("?")[0]);
  return (await res.json()) as T;
}

export type CallrailAccount = { id: string; name: string };
export type CallrailCompany = { id: string; name: string };

export async function listAccounts(apiKey: string): Promise<CallrailAccount[]> {
  const json = await callrailFetch<{ accounts?: { id: string | number; name?: string }[] }>(
    apiKey,
    "/a.json",
  );
  return (json.accounts ?? []).map((a) => ({ id: String(a.id), name: a.name ?? String(a.id) }));
}

export async function listCompanies(apiKey: string, accountId: string): Promise<CallrailCompany[]> {
  const out: CallrailCompany[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const json = await callrailFetch<{
      companies?: { id: string | number; name?: string }[];
      total_pages?: number;
    }>(apiKey, `/a/${encodeURIComponent(accountId)}/companies.json?per_page=250&page=${page}`);
    for (const c of json.companies ?? []) out.push({ id: String(c.id), name: c.name ?? String(c.id) });
    if (page >= (json.total_pages ?? 1)) break;
  }
  return out;
}

export async function getCall(apiKey: string, accountId: string, callId: string): Promise<CallrailCall> {
  const raw = await callrailFetch<unknown>(
    apiKey,
    `/a/${encodeURIComponent(accountId)}/calls/${encodeURIComponent(callId)}.json?fields=${CALL_FIELDS}`,
  );
  return parseCall(raw);
}

export async function listRecentCalls(
  apiKey: string,
  accountId: string,
  companyId: string,
  since: Date,
): Promise<CallrailCall[]> {
  const out: CallrailCall[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const qs = new URLSearchParams({
      company_id: companyId,
      start_date: since.toISOString(),
      fields: CALL_FIELDS,
      per_page: "250",
      page: String(page),
    });
    const json = await callrailFetch<{ calls?: unknown[]; total_pages?: number }>(
      apiKey,
      `/a/${encodeURIComponent(accountId)}/calls.json?${qs}`,
    );
    for (const raw of json.calls ?? []) {
      try {
        out.push(parseCall(raw));
      } catch {
        console.warn("[callrail] skipped a call with missing fields");
      }
    }
    if (page >= (json.total_pages ?? 1)) break;
  }
  return out;
}
