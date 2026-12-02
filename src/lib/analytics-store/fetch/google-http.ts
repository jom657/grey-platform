// A Google API call on a resolved login (Search Console, GA4 Data API, Google Ads,
// Business Profile Performance). The session (session.ts) owns rate limits and
// 401 handling; this only sends the request with the login's access token and
// turns a non-2xx answer into FetchHttpError.
import { accessTokenOf, type ResolvedLogin } from "@/lib/platform/client-login";
import { FetchHttpError, isGoogleLogin, type FetchLogin } from "./types";

const TIMEOUT_MS = 30_000;

export interface GoogleRequest {
  method?: "GET" | "POST";
  body?: unknown;
  headers?: Record<string, string>;
  /** Called on a non-2xx answer before the body is read (e.g. the Ads quota pause). */
  onError?: (res: Response) => Promise<void>;
}

export function googleLogin(login: FetchLogin): ResolvedLogin {
  if (!isGoogleLogin(login)) throw new Error("a Google source needs a Google login");
  return login;
}

export async function googleJson<T>(api: string, login: FetchLogin, url: string, req: GoogleRequest = {}): Promise<T> {
  const token = accessTokenOf(googleLogin(login));
  const res = await fetch(url, {
    method: req.method ?? (req.body === undefined ? "GET" : "POST"),
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(req.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...req.headers,
    },
    ...(req.body === undefined ? {} : { body: JSON.stringify(req.body) }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    if (req.onError) await req.onError(res);
    const text = await res.text().catch(() => "");
    throw new FetchHttpError(res.status, api, text);
  }
  return (await res.json()) as T;
}
