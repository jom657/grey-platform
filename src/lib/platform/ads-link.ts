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
import { accessTokenOf, resolveGreyAdsLogin } from "./client-login";
import { DataSourceIdTakenError, addClientDataSourceId, normalizeExternalId, ownerOfExternalId } from "./data-source-ids";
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

/** The id may be this client's or no one's yet; another client's is refused (one client per id). */
async function assertIdFree(clientAccountId: string, customerId: string): Promise<void> {
  const owner = await ownerOfExternalId("GOOGLE_ADS", customerId);
  if (owner && owner.clientAccountId !== clientAccountId) throw new DataSourceIdTakenError("GOOGLE_ADS", customerId);
}

async function greyHeaders(): Promise<{ managerId: string; headers: Record<string, string> }> {
  const login = await resolveGreyAdsLogin();
  return {
    managerId: login.managerCustomerId,
    headers: {
      Authorization: `Bearer ${accessTokenOf(login)}`,
      "developer-token": login.developerToken,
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
 * Invite the client's Ads account (customer id) to the grey manager and record
 * the id on the client (ClientDataSourceId GOOGLE_ADS). Needs `tool:lsa` on the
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
  await addClientDataSourceId(prisma, clientAccountId, "GOOGLE_ADS", customerId);

  const res = await fetch(`${BASE}/customers/${managerId}/customerClientLinks:mutate`, {
    method: "POST",
    headers,
    body: JSON.stringify({ operation: { create: { clientCustomer: `customers/${customerId}`, status: "PENDING" } } }),
  });
  if (!res.ok) {
    const body = await res.text();
    // ALREADY_INVITED_BY_THIS_MANAGER / ALREADY_MANAGED_BY_THIS_MANAGER.
    if (/ALREADY_(INVITED|MANAGED)_BY_THIS_MANAGER/.test(body)) {
      return { status: await readStatus(customerId), resourceName: null };
    }
    throw new AdsLinkError(adsErrorMessage("Google Ads link request", res.status, body));
  }
  const json = (await res.json()) as { result?: { resourceName?: string } };
  return { status: "PENDING", resourceName: json.result?.resourceName ?? null };
}

/** The grey manager's link to this client's Ads account. Another client's id is refused. */
export async function getAdsLinkStatus(clientAccountId: string, rawCustomerId: string): Promise<AdsLinkStatus> {
  const customerId = customerIdOf(rawCustomerId);
  await assertIdFree(clientAccountId, customerId);
  return readStatus(customerId);
}
