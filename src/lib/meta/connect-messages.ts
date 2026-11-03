// The Facebook connect flow redirects back with a short code, never free text,
// so a crafted link can't put its own words in a MagnetOS toast.
// Client-safe: no server imports.

const ERROR_TEXT = {
  expired: "The sign-in link expired. Try again.",
  wrong_user: "Sign in as the person who started the connection, then try again.",
  cancelled: "Connecting Facebook was cancelled.",
  no_code: "Facebook didn't finish the sign-in. Try again.",
  not_configured: "Facebook isn't set up yet.",
  no_pages: "That Facebook account manages no Pages. Sign in with an account that has a role on the client's Page.",
  failed: "Couldn't connect Facebook. Try again.",
} as const;

export type MetaConnectErrorCode = keyof typeof ERROR_TEXT;
export type MetaConnectStatus = "connected" | "pick" | "error";

export function metaConnectMessage(status: MetaConnectStatus, code: string | null): string {
  if (status === "connected") return "Facebook connected. Check the Page in Blog settings.";
  if (status === "pick") return "Pick the client's Page in Blog settings → Facebook & Instagram.";
  return code && code in ERROR_TEXT ? ERROR_TEXT[code as MetaConnectErrorCode] : ERROR_TEXT.failed;
}

/** A thrown connect error → its code (the full error goes to the server log). */
export function metaConnectErrorCode(e: unknown): MetaConnectErrorCode {
  return (e as { code?: string })?.code === "NOT_CONFIGURED" ? "not_configured" : "failed";
}
