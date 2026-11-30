// The connect flow redirects back with a short code, never free text, so a
// crafted link can't put its own words in a MagnetOS toast.
// Client-safe: no server imports.

const ERROR_TEXT = {
  expired: "The sign-in link expired. Try again.",
  wrong_user: "Sign in as the person who started the connection, then try again.",
  cancelled: "Connecting YouTube was cancelled.",
  no_code: "Google didn't finish the sign-in. Try again.",
  not_configured: "YouTube isn't set up yet.",
  no_channel: "That Google account has no YouTube channel. Pick the client's channel when Google asks.",
  no_refresh: "Google didn't grant lasting access. Remove this app from the account's third-party access, then connect again.",
  failed: "Couldn't connect YouTube. Try again.",
} as const;

export type ConnectErrorCode = keyof typeof ERROR_TEXT;

export function connectMessage(status: "connected" | "error", code: string | null): string {
  if (status === "connected") return "YouTube connected. Check the channel name in Blog settings.";
  return code && code in ERROR_TEXT ? ERROR_TEXT[code as ConnectErrorCode] : ERROR_TEXT.failed;
}

/** A thrown connect error → its code (the full error goes to the server log). */
export function connectErrorCode(e: unknown): ConnectErrorCode {
  const code = (e as { code?: string })?.code;
  const msg = e instanceof Error ? e.message : String(e);
  if (code === "NOT_CONFIGURED") return "not_configured";
  if (/no YouTube channel/i.test(msg)) return "no_channel";
  if (/refresh token/i.test(msg)) return "no_refresh";
  return "failed";
}
