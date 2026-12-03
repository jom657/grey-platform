// The login an LSA customer id's Google calls use (parity spec §6.2): the client
// that lists the id in ClientDataSourceId (service GOOGLE_ADS), then that
// client's resolved login (resolveClientLogin: its own → its agency's own Ads
// manager → the grey Ads manager → fail), with the platform developer token and
// the manager id that login carries. A BROKEN login fails; it never drops to
// grey. An id on no client has no login: nothing guesses an owner for it. On the
// grey Ads manager the id must be linked (CustomerClientLink ACTIVE): until the
// client accepts, every call would fail and still spend the shared
// developer-token quota, so none is made.
import { ClientLoginError, accessTokenOf, forgetClientLogin, resolveClientLogin } from "@/lib/platform/client-login";
import { externalIdRow, ownerOfExternalId } from "@/lib/platform/data-source-ids";

export type LsaLogin = {
  clientAccountId: string;
  token: string;
  developerToken: string;
  /** For the `login-customer-id` header / `manager_customer_id`; absent for a client's own login without one. */
  managerId?: string;
};

export async function lsaLoginFor(customerId: string): Promise<LsaLogin> {
  const row = await externalIdRow("GOOGLE_ADS", customerId);
  if (!row) throw new ClientLoginError("not_connected", "GOOGLE_ADS");
  const login = await resolveClientLogin(row.clientAccountId, "GOOGLE_ADS");
  if (login.kind === "GREY" && row.linkStatus !== "ACTIVE") {
    throw new ClientLoginError("not_connected", "GOOGLE_ADS", "GREY");
  }
  return {
    clientAccountId: row.clientAccountId,
    token: accessTokenOf(login),
    developerToken: login.developerToken ?? "",
    ...(login.managerCustomerId ? { managerId: login.managerCustomerId } : {}),
  };
}

/** After a 401: the next lsaLoginFor refreshes, which notices a revoked grant. */
export async function forgetLsaLogin(customerId: string): Promise<void> {
  const owner = await ownerOfExternalId("GOOGLE_ADS", customerId);
  if (owner) await forgetClientLogin(owner.clientAccountId, "GOOGLE_ADS");
}
