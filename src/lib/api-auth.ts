import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";

/**
 * Validate the external API key and return the row plus creator details.
 * Reads the Authorization: Bearer header, or falls back to ?api_key=<key>
 * on the URL (needed for MCP clients that can't set custom headers, like
 * Claude.ai's connector UI). Updates lastUsedAt as a fire-and-forget.
 * Returns null if the key is missing or unknown.
 */
export async function validateApiKeyDetails(
  request: Request
): Promise<{
  id: string;
  createdBy: { id: string; name: string | null; email: string };
} | null> {
  const authHeader = request.headers.get("authorization");
  let key: string | null = null;
  if (authHeader?.startsWith("Bearer ")) {
    key = authHeader.slice(7).trim() || null;
  } else {
    try {
      const url = new URL(request.url);
      const q = url.searchParams.get("api_key");
      if (q) key = q.trim() || null;
    } catch {
      /* invalid URL — leave key as null */
    }
  }
  if (!key) return null;

  const apiKey = await prisma.agentAccessKey.findUnique({
    where: { key },
    select: {
      id: true,
      createdBy: { select: { id: true, name: true, email: true } },
    },
  });
  if (!apiKey) return null;

  // Update lastUsedAt fire-and-forget so the auth path stays cheap.
  prisma.agentAccessKey
    .update({ where: { id: apiKey.id }, data: { lastUsedAt: new Date() } })
    .catch(() => {});

  return apiKey;
}

/**
 * Backwards-compatible boolean-only variant. Preserved for existing
 * callers that don't need the key details.
 */
export async function validateApiKey(request: Request): Promise<boolean> {
  return (await validateApiKeyDetails(request)) !== null;
}

/** Standard 401 response for invalid/missing API key */
export function unauthorizedResponse() {
  return NextResponse.json(
    { success: false, error: "Invalid or missing API key" },
    { status: 401 }
  );
}
