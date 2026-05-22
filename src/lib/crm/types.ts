// Shared types for the HighLevel (GHL) integration.
//
// Naming convention: "Crm" prefix on public API. The route paths and lib
// folder dodge HighLevel's brand-string filter (their portal rejects any
// URL containing "ghl"/"highlevel"/"leadconnector"). Internally, model
// names + database columns stay GHL-prefixed since they never leave the DB.

/**
 * Shape of the JSON returned by `POST /oauth/token` when exchanging an
 * authorization code or refreshing a token.
 *
 * HighLevel's docs list these fields verbatim; we model them strictly so
 * a silent schema drift surfaces as a type error rather than a runtime
 * surprise.
 */
export type GhlTokenResponse = {
  access_token: string;
  refresh_token: string;
  /** Seconds until access_token expires. We translate this into an
   *  absolute `tokenExpiresAt` Date at the call site. */
  expires_in: number;
  token_type: "Bearer";
  /** Space-separated scope string GHL granted (may be a subset of what we asked for). */
  scope: string;
  /** Sub-account (Location) install id. Present on Location-scoped installs. */
  locationId?: string;
  /** Agency (Company) install id. Present on Company-scoped installs. */
  companyId?: string;
  /** "Location" or "Company". Tells us whether we got a sub-account token
   *  or an agency token that can mint location tokens. */
  userType: "Location" | "Company";
  /** GHL's installer userId, kept for audit. */
  userId?: string;
};

/** Subset of `GET /locations/:id` we care about for the admin connection list. */
export type GhlLocationInfo = {
  id: string;
  name: string;
  /** Some locations expose a sub-account email/phone — surfaced for context. */
  email?: string;
  phone?: string;
  timezone?: string;
};

/** Wrapper used by the admin UI when listing installed locations. */
export type ConnectedLocationView = {
  id: string;
  locationId: string;
  name: string | null;
  companyId: string | null;
  scopes: string;
  installedAt: Date;
  lastSyncAt: Date | null;
  /** "Company" = agency-scoped token (can mint location tokens).
   *  "Location" = sub-account-scoped token (read/write that location only). */
  userType: string;
  /** True when the access token has < 5 minutes left — UI shows a
   *  "refreshing" hint if so. */
  expiringSoon: boolean;
  /** Whether this token will refresh successfully (heuristic — we don't
   *  proactively call refresh in the list view). */
  hasRefreshToken: boolean;
  /** How many MagnetOS surfaces this location is wired into. */
  projectCount: number;
  clientCount: number;
};
