import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { verifyWebhookToken } from "@/lib/agencies/connections";
import { processWebhookCall } from "@/lib/callrail/leads";
import { callIdFromWebhook } from "@/lib/callrail/parse";

// CallRail doesn't retry, and repeated failures can disable the integration, so
// once the token checks out this always answers 200 quickly and does the work
// afterwards. Anything that fails here is picked up by tickCallrailLeads.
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
  if (!connection || connection.service !== "CALLRAIL") {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const callId = callIdFromWebhook(await req.json().catch(() => null));
  if (callId) {
    void processWebhookCall(connection.agencyId, callId).catch((err) => {
      console.error("[callrail-webhook] failed:", err instanceof Error ? err.message : "error");
    });
  }
  return NextResponse.json({ ok: true });
}
