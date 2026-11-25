import { NextResponse } from "next/server";
import { appUrl } from "@/lib/app-url";
import type { SocialConnectErrorCode, SocialConnectStatus } from "@/lib/social/connect-messages";

/** Back to Tools → Content with a one-time toast (SocialConnectToast). Codes only, never free text. */
export function socialRedirect(provider: string, status: SocialConnectStatus, code?: SocialConnectErrorCode): NextResponse {
  const url = appUrl("/tools/content");
  url.searchParams.set("social", provider);
  url.searchParams.set("status", status);
  if (code) url.searchParams.set("code", code);
  return NextResponse.redirect(url);
}

/** PKCE verifier (X) rides in a short-lived httpOnly cookie scoped to the callback. */
export const pkceCookieName = (provider: string) => `mm_pkce_${provider}`;
