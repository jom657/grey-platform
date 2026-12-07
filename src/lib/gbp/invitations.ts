// Business Profile invitations (My Business Account Management API v1): the client
// invites the agency's Google login as a manager; the access page lists and accepts them.
// Listing is a read; accepting is an outbound write (OUTBOUND_MODE guard).
import { googleApiErrorText } from "@/lib/platform/visible-properties";
import { createLimiter } from "@/lib/platform/limit";
import { assertOutboundAllowed } from "@/lib/platform/outbound";

const BASE = "https://mybusinessaccountmanagement.googleapis.com/v1";
const TIMEOUT_MS = 15_000;

export type GbpInvitation = {
  name: string;
  targetTitle: string | null;
  /** The invitations API returns no website; the caller matches by title. */
  targetWebsite: string | null;
  role: string | null;
};

type RawInvitation = {
  name?: string;
  role?: string;
  targetAccount?: { accountName?: string };
  targetLocation?: { locationName?: string };
};

async function call<T>(accessToken: string, url: string, init: RequestInit, label: string): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(googleApiErrorText(label, res.status, await res.text()));
  return (await res.json()) as T;
}

async function listAccounts(accessToken: string): Promise<string[]> {
  const names: string[] = [];
  let pageToken = "";
  do {
    const qs = pageToken ? `?pageToken=${encodeURIComponent(pageToken)}` : "";
    const page = await call<{ accounts?: { name?: string }[]; nextPageToken?: string }>(
      accessToken,
      `${BASE}/accounts${qs}`,
      { method: "GET" },
      "Business Profile accounts",
    );
    for (const a of page.accounts ?? []) if (a.name) names.push(a.name);
    pageToken = page.nextPageToken ?? "";
  } while (pageToken);
  return names;
}

export async function listGbpInvitations(accessToken: string): Promise<GbpInvitation[]> {
  const limit = createLimiter(4);
  const accounts = await listAccounts(accessToken);
  const perAccount = await Promise.all(
    accounts.map((account) =>
      limit(async () => {
        const res = await call<{ invitations?: RawInvitation[] }>(
          accessToken,
          `${BASE}/${account}/invitations`,
          { method: "GET" },
          "Business Profile invitations",
        );
        return res.invitations ?? [];
      }),
    ),
  );
  const out: GbpInvitation[] = [];
  for (const list of perAccount) {
    for (const inv of list) {
      if (!inv.name) continue;
      out.push({
        name: inv.name,
        targetTitle: inv.targetLocation?.locationName ?? inv.targetAccount?.accountName ?? null,
        targetWebsite: null,
        role: inv.role ?? null,
      });
    }
  }
  return out;
}

export async function acceptGbpInvitation(accessToken: string, invitationName: string): Promise<void> {
  assertOutboundAllowed("gbp", invitationName);
  await call<unknown>(accessToken, `${BASE}/${invitationName}:accept`, { method: "POST", body: "{}" }, "Business Profile accept");
}
