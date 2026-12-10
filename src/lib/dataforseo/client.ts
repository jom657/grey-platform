// Shared DataForSEO client — Basic auth, JSON POST. Used by the Rank Tracker
// and Backlinks analytics features. Graceful-off when creds are unset.

export function isDataForSeoConfigured(): boolean {
  return !!(process.env.DATAFORSEO_LOGIN && process.env.DATAFORSEO_PASSWORD);
}

function authHeader(): string {
  const login = process.env.DATAFORSEO_LOGIN ?? "";
  const password = process.env.DATAFORSEO_PASSWORD ?? "";
  return "Basic " + Buffer.from(`${login}:${password}`).toString("base64");
}

/** POST to a DataForSEO v3 endpoint. Throws on transport error, non-2xx, or a
 *  top-level `status_code >= 40000` (auth / quota / malformed). Per-task errors
 *  are left for the caller to inspect. */
export async function dfsPost<T = unknown>(
  path: string,
  body: unknown,
  opts?: { signal?: AbortSignal },
): Promise<T> {
  const res = await fetch(`https://api.dataforseo.com${path}`, {
    method: "POST",
    headers: {
      Authorization: authHeader(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    ...(opts?.signal ? { signal: opts.signal } : {}),
  });

  const json = (await res.json().catch(() => null)) as
    | (T & { status_code?: number; status_message?: string })
    | null;

  if (!res.ok || !json) {
    throw new Error(`DataForSEO ${path} → HTTP ${res.status}`);
  }
  if (typeof json.status_code === "number" && json.status_code >= 40000) {
    throw new Error(
      `DataForSEO ${path} → ${json.status_code}: ${json.status_message ?? "error"}`
    );
  }
  return json as T;
}

/** The top-level `cost` of a response (USD), when it is a finite number of 0 or more. */
export function dfsCost(json: unknown): number | null {
  const cost = (json as { cost?: unknown } | null)?.cost;
  return typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : null;
}
