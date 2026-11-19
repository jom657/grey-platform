import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/lib/app-url";
import type { MetaConnectErrorCode, MetaConnectStatus } from "@/lib/meta/connect-messages";

/** Back to Tools → Content with a one-time toast (MetaConnectToast). Codes only, never free text. */
export function metaRedirect(req: NextRequest, status: MetaConnectStatus, code?: MetaConnectErrorCode): NextResponse {
  const url = appUrl("/tools/content");
  url.searchParams.set("tab", "posts");
  url.searchParams.set("meta", status);
  if (code) url.searchParams.set("code", code);
  return NextResponse.redirect(url);
}
