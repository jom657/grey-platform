import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";

/**
 * Validate the external API key from the Authorization header.
 * Checks against API keys stored in the database.
 * Also updates lastUsedAt on successful validation.
 * Expected format: "Bearer <key>"
 */
export async function validateApiKey(request: Request): Promise<boolean> {
  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) return false;

  const key = authHeader.slice(7);
  if (!key) return false;

  const apiKey = await prisma.agentAccessKey.findUnique({ where: { key } });
  if (!apiKey) return false;

  // Update lastUsedAt (fire-and-forget)
  prisma.agentAccessKey
    .update({ where: { id: apiKey.id }, data: { lastUsedAt: new Date() } })
    .catch(() => {});

  return true;
}

/** Standard 401 response for invalid/missing API key */
export function unauthorizedResponse() {
  return NextResponse.json(
    { success: false, error: "Invalid or missing API key" },
    { status: 401 }
  );
}
