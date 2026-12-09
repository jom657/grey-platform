// Shared by the team agency detail and the agency's own Settings page.
import { hasWorkingGoogle } from "@/lib/agencies/sign-in-links";
import { googleReconnectNeeded } from "@/lib/agencies/google-oauth";

/** Which grey-capable services this agency runs on the grey account (no own row, grey connected). */
export async function greyServices(agencyId: string, own: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const service of ["GOOGLE_GBP", "GOOGLE_GMAIL", "GOOGLE_DRIVE"] as const) {
    if (!own.includes(service) && (await hasWorkingGoogle(agencyId, service))) out.push(service);
  }
  return out;
}

/** A Google grant not made on the platform OAuth client: the resolver refuses it (B4). */
export function connectionNeedsReconnect(service: string, status: string, oauthClientId: string | null | undefined): boolean {
  return status === "CONNECTED" && googleReconnectNeeded(service, oauthClientId);
}
