import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { verifyWebhookToken } from "@/lib/agencies/connections";
import { handleWhapiEvent } from "@/lib/whatsapp/whapi-webhook-handler";

// Whapi events for one agency's number. The token in the URL proves the caller,
// and the connection says which agency the number belongs to. Bodies hold client
// conversations, so nothing from them is logged.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ connectionId: string }> },
): Promise<Response> {
  const { connectionId } = await params;
  const token = new URL(req.url).searchParams.get("t") ?? "";
  if (!verifyWebhookToken(connectionId, token)) {
    return NextResponse.json({ error: "invalid token" }, { status: 401 });
  }

  const connection = await prisma.agencyConnection.findUnique({
    where: { id: connectionId },
    select: { agencyId: true, service: true },
  });
  if (!connection || connection.service !== "WHATSAPP") {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  try {
    await handleWhapiEvent(payload as Parameters<typeof handleWhapiEvent>[0], {
      agencyId: connection.agencyId,
    });
  } catch (err) {
    // Same as the main webhook: don't make Whapi retry a poison payload.
    console.error("[whapi-agency-webhook] handler error:", err instanceof Error ? err.message : "unknown");
  }
  return NextResponse.json({ ok: true });
}
