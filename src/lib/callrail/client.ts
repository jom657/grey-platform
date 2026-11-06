// CallRail API v3. Keys are tied to a CallRail user and can span several accounts.

const BASE = "https://api.callrail.com/v3";
const TIMEOUT_MS = 15_000;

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

export async function listAccounts(apiKey: string): Promise<CallrailAccount[]> {
  const json = await callrailFetch<{ accounts?: { id: string | number; name?: string }[] }>(
    apiKey,
    "/a.json",
  );
  return (json.accounts ?? []).map((a) => ({ id: String(a.id), name: a.name ?? String(a.id) }));
}
