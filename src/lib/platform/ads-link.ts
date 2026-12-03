// Linking a client's Google Ads account to the platform's grey Ads manager
// (parity spec §6.1 "Grey Ads"): the team enters the client's customer id and
// sends a CustomerClientLink invitation from the grey manager; the client
// accepts it in Google Ads, after which the resolver's grey step can run its LSA
// calls (grey manager id + platform developer token). Team-only: the data
// sources card (B5) calls these through team server actions; no portal path.
//
// Sending is an outbound write (OUTBOUND_MODE: refused when off, allowlist in
// test). Reading the status is a read and isn't guarded.
import prisma from "@/lib/prisma";
import { agencyHasFeature } from "@/lib/agencies/features";
import { adsErrorMessage, GADS_API_VERSION } from "@/lib/lsa/ads-api";
import { ClientLoginError, accessTokenOf, checkClientLogins, resolveGreyAdsLogin } from "./client-login";
import {
  DataSourceIdTakenError,
  addClientDataSourceId,
  anyOwnerOfExternalId,
  normalizeExternalId,
  setAdsLinkStatus,
} from "./data-source-ids";
import { assertOutboundAllowed } from "./outbound";

const BASE = `https://googleads.googleapis.com/${GADS_API_VERSION}`;

/** Google's CustomerClientLink statuses, plus NONE when the grey manager has no link. */
export type AdsLinkStatus = "PENDING" | "ACTIVE" | "REFUSED" | "CANCELED" | "INACTIVE" | "NONE";

export class AdsLinkError extends Error {
  constructor(
    message: string,
    public code: "invalid_id" | "feature_off" | "not_found" | "google" = "google",
  ) {
    super(message);
    this.name = "AdsLinkError";
  }
}

function customerIdOf(raw: string): string {
  const id = normalizeExternalId("GOOGLE_ADS", raw ?? "");
  if (id.length !== 10) throw new AdsLinkError("A Google Ads customer id has 10 digits", "invalid_id");
  return id;
}

/**
 * The id may be this client's or no one's yet. Another client's row, even an
 * inactive one, refuses it before anything goes to Google: recording it later
 * would fail on the unique id and leave the invitation sent but orphaned.
 */
async function assertIdFree(clientAccountId: string, customerId: string): Promise<void> {
  const owner = await anyOwnerOfExternalId("GOOGLE_ADS", customerId);
  if (owner && owner !== clientAccountId) throw new DataSourceIdTakenError("GOOGLE_ADS", customerId);
}

async function greyHeaders(): Promise<{ managerId: string; headers: Record<string, string> }> {
  const login = await resolveGreyAdsLogin();
  return {
    managerId: login.managerCustomerId,
    headers: {
      Authorization: `Bearer ${accessTokenOf(login)}`,
      ...(login.developerToken ? { "developer-token": login.developerToken } : {}),
      "login-customer-id": login.managerCustomerId,
      "Content-Type": "application/json",
    },
  };
}

const RANK: AdsLinkStatus[] = ["ACTIVE", "PENDING", "REFUSED", "CANCELED", "INACTIVE"];

async function readStatus(customerId: string): Promise<AdsLinkStatus> {
  const { managerId, headers } = await greyHeaders();
  const query = [
    "SELECT customer_client_link.client_customer, customer_client_link.status, customer_client_link.manager_link_id",
    "FROM customer_client_link",
    `WHERE customer_client_link.client_customer = 'customers/${customerId}'`,
  ].join("\n");
  const res = await fetch(`${BASE}/customers/${managerId}/googleAds:search`, {
    method: "POST",
    headers,
    body: JSON.stringify({ query }),
  });
  if (!res.ok) throw new AdsLinkError(adsErrorMessage("Google Ads link status", res.status, await res.text()));
  const json = (await res.json()) as { results?: { customerClientLink?: { status?: string } }[] };
  const statuses = (json.results ?? []).map((r) => r.customerClientLink?.status as AdsLinkStatus | undefined);
  // A manager can hold old refused or cancelled links next to the current one.
  return RANK.find((s) => statuses.includes(s)) ?? "NONE";
}

/**
 * Invite the client's Ads account (customer id) to the grey manager; once Google
 * accepts the request (or says it already has it), record the id on the client
 * (ClientDataSourceId GOOGLE_ADS) with its link status. Needs `tool:lsa` on the
 * client's agency (Magnet included, like any agency). An invitation Google
 * already has returns the current status instead of failing.
 */
export async function sendAdsLinkRequest(
  clientAccountId: string,
  rawCustomerId: string,
): Promise<{ status: AdsLinkStatus; resourceName: string | null }> {
  const customerId = customerIdOf(rawCustomerId);
  // Before any login, write or Google call.
  assertOutboundAllowed("ads", customerId);

  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { agencyId: true, agency: { select: { kind: true, features: true } } },
  });
  if (!client) throw new AdsLinkError("Client not found", "not_found");
  if (!agencyHasFeature(client.agency, "tool:lsa")) {
    throw new AdsLinkError("LSA isn't turned on for this client's agency", "feature_off");
  }
  await assertIdFree(clientAccountId, customerId);

  const { managerId, headers } = await greyHeaders();
  const res = await fetch(`${BASE}/customers/${managerId}/customerClientLinks:mutate`, {
    method: "POST",
    headers,
    body: JSON.stringify({ operation: { create: { clientCustomer: `customers/${customerId}`, status: "PENDING" } } }),
  });
  let result: { status: AdsLinkStatus; resourceName: string | null };
  if (!res.ok) {
    const body = await res.text();
    // ALREADY_INVITED_BY_THIS_MANAGER / ALREADY_MANAGED_BY_THIS_MANAGER.
    if (!/ALREADY_(INVITED|MANAGED)_BY_THIS_MANAGER/.test(body)) {
      // Nothing is recorded: a mistyped or refused id never lands on the client.
      throw new AdsLinkError(adsErrorMessage("Google Ads link request", res.status, body));
    }
    result = { status: await readStatus(customerId), resourceName: null };
  } else {
    const json = (await res.json()) as { result?: { resourceName?: string } };
    result = { status: "PENDING", resourceName: json.result?.resourceName ?? null };
  }
  // Only now, with Google's answer in hand, the id goes on the client, with its
  // link status (an id runs on the grey manager only once ACTIVE).
  await prisma.$transaction(async (tx) => {
    await addClientDataSourceId(tx, clientAccountId, "GOOGLE_ADS", customerId);
    await setAdsLinkStatus(tx, clientAccountId, customerId, result.status);
  });
  return result;
}

/**
 * The grey manager's link to this client's Ads account, read from Google and
 * stored on the client's id (if it has it). Another client's id is refused.
 */
export async function getAdsLinkStatus(clientAccountId: string, rawCustomerId: string): Promise<AdsLinkStatus> {
  const customerId = customerIdOf(rawCustomerId);
  await assertIdFree(clientAccountId, customerId);
  const status = await readStatus(customerId);
  await setAdsLinkStatus(prisma, clientAccountId, customerId, status);
  return status;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * For the LSA ticks: re-read the link status of Ads ids that run on the grey
 * manager and aren't ACTIVE yet, at most once a day per id (one manager-level
 * query each; never a per-lead call). Ids on another login are only stamped
 * `linkCheckedAt`, so they aren't selected again for a day. Returns how many were checked. A missing
 * grey login skips the round; failures are logged, never thrown.
 */
export async function refreshPendingAdsLinks(now = new Date()): Promise<number> {
  const due = await prisma.clientDataSourceId.findMany({
    where: {
      service: "GOOGLE_ADS",
      active: true,
      OR: [{ linkStatus: null }, { linkStatus: { not: "ACTIVE" } }],
      AND: [{ OR: [{ linkCheckedAt: null }, { linkCheckedAt: { lt: new Date(now.getTime() - DAY_MS) } }] }],
    },
    select: { externalId: true, dataSource: { select: { clientAccountId: true } } },
  });
  if (due.length === 0) return 0;
  const logins = await checkClientLogins(
    due.map((d) => d.dataSource.clientAccountId),
    "GOOGLE_ADS",
  );
  let checked = 0;
  // Ids not on the grey manager (own login, or none right now) need no link.
  // Stamp them as checked so they aren't picked again until tomorrow.
  const notGrey = due.filter((d) => {
    const login = logins.get(d.dataSource.clientAccountId);
    return !login?.ok || login.kind !== "GREY";
  });
  if (notGrey.length) {
    await prisma.clientDataSourceId.updateMany({
      where: { service: "GOOGLE_ADS", externalId: { in: notGrey.map((d) => d.externalId) } },
      data: { linkCheckedAt: now },
    });
  }
  for (const d of due) {
    const login = logins.get(d.dataSource.clientAccountId);
    if (!login?.ok || login.kind !== "GREY") continue;
    try {
      const status = await readStatus(d.externalId);
      await setAdsLinkStatus(prisma, d.dataSource.clientAccountId, d.externalId, status, now);
      checked += 1;
    } catch (err) {
      console.error(`[ads-link] status check failed for ${d.externalId}:`, err instanceof Error ? err.message : "error");
      if (err instanceof ClientLoginError) break; // no grey login: nothing else can be checked this round
    }
  }
  return checked;
}
