// "Client surface" pages (the report at /r/<token>, /client-login and /my-report) must not carry the
// platform's name or logos, not even in the page payload. src/proxy.ts marks those requests with
// a request header and the root layout reads it here to render a neutral brand.
// The mark can only make a page MORE neutral: it is read for display only and grants nothing, so a
// client that sends it by hand to another path just blanks the brand in its own response.
import { headers } from "next/headers";

export const CLIENT_SURFACE_HEADER = "x-client-surface";

/** Path prefixes that are client surfaces (the proxy marks these requests). */
export function isClientSurfacePath(pathname: string): boolean {
  return (
    pathname.startsWith("/r/") ||
    pathname.startsWith("/access/") ||
    // Agency invite links: agency-facing, same rules (no platform brand, no-store, noindex).
    pathname.startsWith("/join/") ||
    pathname === "/client-login" ||
    pathname.startsWith("/client-login/") ||
    pathname === "/my-report" ||
    pathname.startsWith("/my-report/")
  );
}

export async function isClientSurface(): Promise<boolean> {
  return (await headers()).get(CLIENT_SURFACE_HEADER) === "1";
}
