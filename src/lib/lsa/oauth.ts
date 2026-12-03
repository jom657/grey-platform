// What LSA / Google Ads work needs from the server. There is no server-setting
// Ads login (Task B0): every customer id runs on its agency's own GOOGLE_ADS
// connection (manager account + refresh token), Magnet included, refreshed with
// the platform OAuth client, and every Ads call carries the platform developer
// token. Only those two platform settings live in the environment.

export class LsaOauthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LsaOauthError";
  }
}

const REQUIRED = ["PLATFORM_GOOGLE_CLIENT_ID", "PLATFORM_GOOGLE_CLIENT_SECRET", "PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN"];

/** The platform developer token for every agency's Google Ads calls ("" when unset). */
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
