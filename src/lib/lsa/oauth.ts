// What LSA / Google Ads work needs from the server. There is no server-setting
// Ads login (Task B0): every customer id runs on its agency's own GOOGLE_ADS
// connection (manager account + refresh token), Magnet included, refreshed with
// the platform OAuth client. Ads API access belongs to that client's Cloud project
// (Sept 2026); the old developer token is optional and sent only when set.

export class LsaOauthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LsaOauthError";
  }
}

const REQUIRED = ["PLATFORM_GOOGLE_CLIENT_ID", "PLATFORM_GOOGLE_CLIENT_SECRET"];

/** The legacy Ads developer token ("" when unset: no header is sent). */
export function adsDeveloperToken(): string {
  return process.env.PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN ?? "";
}

export function isLsaConfigured(): boolean {
  return missingLsaAdsEnvVars().length === 0;
}

/**
 * Names of the platform settings LSA ingestion + auto-reply need that are
 * missing in THIS environment (names only, never values). Each agency's own
 * login is checked per call (AgencyConnectionError when missing or broken).
 */
export function missingLsaAdsEnvVars(): string[] {
  return REQUIRED.filter((k) => !process.env[k]);
}
