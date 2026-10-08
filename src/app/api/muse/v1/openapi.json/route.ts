import { NextResponse } from "next/server";
import { buildMuseOpenApi } from "@/lib/muse/openapi";

// Public: the document describes the API but grants no access.
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const base = process.env.NEXT_PUBLIC_APP_URL || new URL(req.url).origin;
  return NextResponse.json(buildMuseOpenApi(base), {
    headers: { "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" },
  });
}
